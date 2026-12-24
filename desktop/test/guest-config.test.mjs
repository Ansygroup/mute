import assert from 'node:assert/strict';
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
