import {execFileSync} from "child_process";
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
