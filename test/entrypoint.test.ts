import {execFileSync, spawnSync} from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

test.each([
    {cwd: 'workspace', outputDir: 'custom-out', expected: 'sub/custom-out'},
    {cwd: '.', outputDir: '.', expected: 'sub'},
    {cwd: '.', outputDir: '', expected: 'sub/target/maven-license-info-action'},
])('resolves output-dir "$outputDir" from a workspace-relative work-dir', ({cwd, outputDir, expected}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'license-action-'));
    try {
        const dist = path.join(root, 'dist');
        const workspace = path.join(root, 'workspace');
        fs.cpSync(path.join(__dirname, '../dist'), dist, {recursive: true});
        fs.mkdirSync(path.join(workspace, 'sub'), {recursive: true});
        fs.writeFileSync(path.join(workspace, 'sub', 'pom.xml'), '<project/>');

        execFileSync(process.execPath, [path.join(dist, 'index.js')], {
            cwd: path.join(root, cwd),
            env: {
                GITHUB_WORKSPACE: workspace,
                'INPUT_WORK-DIR': 'sub',
                'INPUT_OUTPUT-DIR': outputDir,
                'INPUT_EXCLUDE-SCOPES': 'compile,provided,runtime,test,system,import'
            }
        });

        expect(fs.existsSync(path.join(dist, 'sub'))).toBe(false);
        expect(fs.readdirSync(path.join(workspace, expected))).toEqual(
            expect.arrayContaining(['licenses.json', 'dependencies.json'])
        );
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test.each([0, 1, -1])('updates Markdown badges only within depth %i', depth => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'license-badges-'));
    try {
        const badge = '![c_license_count](https://img.shields.io/badge/licenses-42-red)';
        const files = ['README.md', 'a/README.md', 'a/child/README.md', 'b/README.md', 'c/README.md', 'README.md.bak'];
        for (const file of files) {
            fs.mkdirSync(path.dirname(path.join(workspace, file)), {recursive: true});
            fs.writeFileSync(path.join(workspace, file), badge);
        }

        execFileSync(process.execPath, [path.join(__dirname, '../dist/index.js')], {
            cwd: workspace,
            env: {
                'INPUT_DEEP': String(depth),
                'INPUT_EXCLUDE-SCOPES': 'compile,provided,runtime,test,system,import'
            }
        });

        const updated = files.filter(file => fs.readFileSync(path.join(workspace, file), 'utf8') !== badge);
        expect(updated).toEqual(files.filter(file =>
            file.endsWith('.md') && (depth === -1 || file.split('/').length <= depth + 1)));
    } finally {
        fs.rmSync(workspace, {recursive: true, force: true});
    }
});

test('updates adjacent badges independently and skips linked Markdown files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'license-links-'));
    try {
        const project = path.join(root, 'project');
        fs.mkdirSync(project);
        const readme = path.join(project, 'README.md');
        const outside = path.join(root, 'outside.md');
        const badges = '![c_license_count](https://img.shields.io/badge/old-0-red?style=flat) ' +
            '![c_dependency_count](https://badgen.net/badge/old/0/red)';
        fs.writeFileSync(readme, badges);
        fs.writeFileSync(outside, badges);
        if (process.platform !== 'win32') fs.symlinkSync(outside, path.join(project, 'linked.md'));

        execFileSync(process.execPath, [path.join(__dirname, '../dist/index.js')], {
            cwd: project,
            env: {'INPUT_EXCLUDE-SCOPES': 'compile,provided,runtime,test,system,import'}
        });

        expect(fs.readFileSync(readme, 'utf8')).toBe(
            '![c_license_count](https://img.shields.io/badge/licenses-0-4c1?style=flat) ' +
            '![c_dependency_count](https://badgen.net/badge/dependencies/0/4c1)');
        expect(fs.readFileSync(outside, 'utf8')).toBe(badges);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test('replaces an existing report without modifying another file linked to it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'license-report-'));
    try {
        const outside = path.join(root, 'original.json');
        const dir = path.join(root, 'reports');
        const report = path.join(dir, 'licenses.json');
        fs.mkdirSync(dir);
        fs.writeFileSync(outside, 'original');
        fs.linkSync(outside, report);
        execFileSync(process.execPath, [path.join(__dirname, '../dist/index.js')], {
            cwd: root,
            env: {
                'INPUT_OUTPUT-DIR': 'reports',
                'INPUT_EXCLUDE-SCOPES': 'compile,provided,runtime,test,system,import'
            }
        });
        expect(fs.readFileSync(report, 'utf8')).toBe('[]');
        expect(fs.readFileSync(outside, 'utf8')).toBe('original');
        expect(fs.readdirSync(dir).some(name => name.startsWith('.license-'))).toBe(false);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test('rejects invalid depth before generating reports', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'license-depth-'));
    try {
        const result = spawnSync(process.execPath, [path.join(__dirname, '../dist/index.js')], {
            cwd: root, encoding: 'utf8', env: {'INPUT_DEEP': '-2'}
        });
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('deep must be -1 or a non-negative integer');
        expect(fs.readdirSync(root)).toEqual([]);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});
