import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { protectNetworks } from '../runtime/guest-config.mjs';

// The desktop guards the workspace's egress at the host's bridge, the Compose deployments guard it
// inside the workspace's network namespace (src/providers/docker/workspace-network.sh). Same
// ranges, different shape. The IPv4 half shipped alone and the IPv6 half did not exist, so the
// desktop was the one deployment where a command could still reach an IPv6 address.

const sections = () => {
  const split = protectNetworks.indexOf('MUTE-WORKLOADS6');
  assert.notEqual(split, -1, 'the IPv6 half is gone');
  return { ipv4: protectNetworks.slice(0, split), ipv6: protectNetworks.slice(split) };
};

// The IPv4 chain's name is read out of the script rather than written here: the old name may not
// grow, and a test that spelled it would put a new occurrence in the tree.
function chainOf(text) {
  return /:([A-Za-z0-9_-]+) - \[0:0\]/.exec(text)?.[1];
}

test('the IPv6 half runs only where Docker made the chain it inserts into', () => {
  // The guest's dockerd runs with ip6tables off, so the DOCKER-USER chain does not exist in the IPv6
  // filter table on Windows. An unconditional insert failed with "No chain/target/match by that
  // name", set -e took the storage step down with it, and the computer never reached ready. This
  // fails if the guard is removed and if a rule is added outside it.
  const guard = protectNetworks.indexOf('if ip6tables -w 10 -S DOCKER-USER');
  assert.notEqual(guard, -1, 'the IPv6 half is inserted without checking the chain exists');
  const ipv6 = protectNetworks.slice(guard);
  assert.match(ipv6, /^if ip6tables -w 10 -S DOCKER-USER >\/dev\/null 2>&1; then/);
  assert.match(ipv6.trimEnd(), /fi$/);
  const { ipv4 } = sections();
  assert.ok(
    !/ip6tables[^\n]*(-I |--insert|-A )/.test(ipv4),
    'an IPv6 rule is outside the guard, where it fails on a guest without the chain',
  );
});

test('the guest disables IPv6 filtering, which is why the chain is absent', async () => {
  const config = await readFile(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'guest-config.mjs'),
    'utf8',
  );
  assert.match(config, /"ip6tables":false/);
  const windows = await readFile(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'Dockerfile.windows'),
    'utf8',
  );
  assert.match(windows, /"ip6tables":false/);
});

test('the desktop drops every IPv6 packet from the workspace, not a list of ranges', () => {
  const { ipv6 } = sections();
  assert.match(ipv6, /-A MUTE-WORKLOADS6 -j REJECT/);
  assert.ok(
    !/-A MUTE-WORKLOADS6 -d /.test(ipv6),
    'the IPv6 chain filters by range; the Compose sidecar drops all of IPv6 but loopback',
  );
  assert.match(ipv6, /ip6tables-restore --wait 10 --noflush/);
});

test('both address families guard the workload interfaces and the control interface', () => {
  const { ipv4, ipv6 } = sections();
  for (const [family, section, chain] of [
    ['iptables', ipv4, chainOf(ipv4)],
    ['ip6tables', ipv6, 'MUTE-WORKLOADS6'],
  ]) {
    assert.match(
      section,
      /for interface in mute-workspace mute-browser; do/,
      `${family}: the loop no longer names both workload interfaces`,
    );
    assert.ok(
      section.includes(`${family} -w 10 -C DOCKER-USER -i "$interface" -j ${chain}`),
      `${family}: no DOCKER-USER jump for the workload interfaces`,
    );
    assert.ok(
      section.includes(`${family} -w 10 -I DOCKER-USER 1 -i "$interface" -j ${chain}`),
      `${family}: the jump is never inserted`,
    );
    assert.ok(
      section.includes(`${family} -w 10 -C INPUT -i "$interface" -j DROP`),
      `${family}: input from the workload interfaces is not dropped`,
    );
    assert.ok(
      section.includes(`${family} -w 10 -I INPUT 1 -i "$interface" -j DROP`),
      `${family}: the input drop is never inserted`,
    );
    const control = `${family} -w 10 -C DOCKER-USER -i mute-control -m conntrack --ctstate NEW`;
    assert.ok(
      section.includes(`${control} -j REJECT`),
      `${family}: a new connection from the control interface is not refused`,
    );
  }
});

test('the IPv4 half still refuses the private and link-local ranges', () => {
  const { ipv4 } = sections();
  const ranges = /for range in ([^;]+); do/.exec(ipv4)?.[1].trim().split(/\s+/) ?? [];
  const expected = [
    '10.0.0.0/8',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.168.0.0/16',
  ];
  for (const range of expected)
    assert.ok(ranges.includes(range), `the guard no longer refuses ${range}`);
  const chain = chainOf(ipv4);
  assert.ok(ipv4.includes(`-A ${chain} -d $range -j REJECT`), chain);
  assert.ok(ipv4.includes(`-A ${chain} -j RETURN`), chain);
});
