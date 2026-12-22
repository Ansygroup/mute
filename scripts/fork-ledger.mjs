#!/usr/bin/env node
/*
 * The fork ledger: how many files in this tree came from n8n's Nod.
 *
 * Every figure the rebuild plan quotes about Nod is produced by this command, so the plan can be
 * checked instead of trusted. It counts files, not lines, and it says which basis it counted.
 *
 * The comparison point is the tag `upstream-fork-point`, which marks the last upstream commit before
 * this repository's own history begins. Nothing here reaches the network: both sides are read from
 * this clone, so two people on the same commit get the same answer.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Directories that are not product code. Excluded from the code-path basis, never from the census. */
export const notCode = ['docs', 'evals', 'public', '.claude', '.agents', 'patches'];

export const defaultForkPoint = 'upstream-fork-point';

const group = (file) => {
    const parts = file.split('/');
    if (file.startsWith('src/')) return parts.slice(0, 2).join('/');
    return parts.length > 1 ? parts[0] : '(root)';
};

/**
 * Classify one comparison. Pure: it takes the three file lists and returns the split, so a test can
 * assert it without a repository.
 */
export function classify({ forkFiles, refFiles, changed }) {
    const fork = new Set(forkFiles);
    const ref = new Set(refFiles);
    const differs = new Set(changed);
    const split = { new: [], edited: [], identical: [], deleted: [] };
    for (const file of ref) {
        if (!fork.has(file)) split.new.push(file);
        else if (differs.has(file)) split.edited.push(file);
        else split.identical.push(file);
    }
    for (const file of fork) if (!ref.has(file)) split.deleted.push(file);
    return split;
}

/** Roll a split up by directory, largest first, and mark the code-path basis. */
export function byDirectory(split) {
    const rows = new Map();
    const row = (name) => {
        if (!rows.has(name)) rows.set(name, { directory: name, new: 0, edited: 0, identical: 0, deleted: 0 });
        return rows.get(name);
    };
    for (const kind of ['new', 'edited', 'identical', 'deleted']) {
        for (const file of split[kind]) row(group(file))[kind] += 1;
    }
    return [...rows.values()]
        .map((entry) => {
            const nod = entry.edited + entry.identical;
            return { ...entry, nod, codePath: notCode.every((prefix) => entry.directory.split('/')[0] !== prefix) };
        })
        .sort((left, right) => right.nod - left.nod || right.new - left.new);
}

/** The totals, on both bases, plus the difference the plan calls the tail. */
export function totals(split) {
    const rows = byDirectory(split);
    const sum = (pick) => rows.reduce((total, entry) => total + pick(entry), 0);
    const census = sum((entry) => entry.nod);
    const codePath = sum((entry) => (entry.codePath ? entry.nod : 0));
    return {
        new: split.new.length,
        edited: split.edited.length,
        identical: split.identical.length,
        deleted: split.deleted.length,
        nod: census,
        census,
        codePath,
        tail: census - codePath,
    };
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

function mustResolve(ref, cwd) {
    try {
        return git(['rev-parse', '--verify', `${ref}^{commit}`], cwd).trim();
    } catch {
        throw new Error(
            `The fork ledger cannot find "${ref}" in ${cwd}. It compares against the tag upstream-fork-point, ` +
                'so a clone without that tag cannot be counted. Nothing was counted: a missing ref is not zero.',
        );
    }
}

const lines = (text) => text.split('\n').filter(Boolean);

function read(cwd, ref, forkPoint) {
    const forkSha = mustResolve(forkPoint, cwd);
    const refSha = mustResolve(ref, cwd);
    const forkFiles = lines(git(['ls-tree', '-r', '--name-only', forkSha], cwd));
    const refFiles = lines(git(['ls-tree', '-r', '--name-only', refSha], cwd));
    const changed = lines(git(['diff', '--name-only', '--no-renames', forkSha, refSha], cwd));
    return { forkSha, refSha, forkFiles, refFiles, changed };
}

export function ledger({ cwd = process.cwd(), ref = 'HEAD', forkPoint = defaultForkPoint } = {}) {
    const { forkSha, refSha, forkFiles, refFiles, changed } = read(cwd, ref, forkPoint);
    const split = classify({ forkFiles, refFiles, changed });
    return { forkPoint: forkSha, ref: refSha, split, totals: totals(split), rows: byDirectory(split) };
}

function print(result, { json }) {
    if (json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
    }
    const { rows, totals: total } = result;
    process.stdout.write(`fork point  ${result.forkPoint}\ncounted     ${result.ref}\n\n`);
    process.stdout.write('directory                   new  edited  identical  nod files\n');
    for (const entry of rows) {
        process.stdout.write(
            `${entry.directory.padEnd(24)}${String(entry.new).padStart(5)}${String(entry.edited).padStart(8)}` +
                `${String(entry.identical).padStart(11)}${String(entry.nod).padStart(11)}\n`,
        );
    }
    process.stdout.write(
        `\nnew files ${total.new}   edited Nod ${total.edited}   identical Nod ${total.identical}   deleted ${total.deleted}\n` +
            `Nod files, whole tree ${total.census}   code paths only ${total.codePath}   tail ${total.tail}\n` +
            '\nThe two bases are not interchangeable: a figure that does not say which one it used is not a figure.\n',
    );
}

if (import.meta.url === `file://${resolve(process.argv[1] ?? '')}`) {
    const args = process.argv.slice(2);
    const flag = (name) => {
        const at = args.indexOf(name);
        return at === -1 ? undefined : args[at + 1];
    };
    try {
        print(
            ledger({ ref: flag('--ref') ?? 'HEAD', forkPoint: flag('--fork-point') ?? defaultForkPoint, cwd: process.cwd() }),
            { json: args.includes('--json') },
        );
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exit(2);
    }
}
