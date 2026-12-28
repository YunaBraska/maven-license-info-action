import * as fs from "fs";
import * as os from 'os';
import * as path from 'path';
import {isEmpty} from '../src/common_processing';

const main = require('../src/index');

let workDir: string;

beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'license-project-'));
    fs.cpSync(path.join(__dirname, 'resources/maven/project/wrapper_17'), workDir, {recursive: true});
});

afterEach(() => {
    fs.rmSync(workDir, {recursive: true, force: true, maxRetries: 10});
});

test('Test on empty dir', () => {
    const emptyDir = path.join(workDir, 'empty_dir');
    fs.mkdirSync(emptyDir);
    let outputs = main.run(emptyDir, -1, null, null, null, null, null);
    withResultLogOnFailure(outputs, () => {
        expect(outputs.errors[0]).toEqual(`Empty work-dir [${emptyDir}] - nothing to process`);
        expect(outputs.errors.length).toEqual(1);
    });
});

test('Test on wrapper_17 dir', () => {
    let outputs = main.run(workDir, -1, null, null, null, null, null);
    withResultLogOnFailure(outputs, () => {
        expect(outputs.result.get('scopes')).toEqual('compile, test');
        expect(outputs.result.get('scopes_all')).toEqual('compile, import, provided, runtime, system, test');

        expect(outputs.result.get('dependency_count')).toEqual(63);
        expect(outputs.result.get('dependency_count_compile')).toEqual(34);
        expect(outputs.result.get('dependency_count_import')).toEqual(0);
        expect(outputs.result.get('dependency_count_provided')).toEqual(0);
        expect(outputs.result.get('dependency_count_runtime')).toEqual(0);
        expect(outputs.result.get('dependency_count_system')).toEqual(0);
        expect(outputs.result.get('dependency_count_test')).toEqual(29);
        expect(outputs.result.get('dependency_list')).toContain("com.itextpdf:itextpdf:5.5.0");

        expect(outputs.result.get('license_count')).toEqual(10);
        expect(outputs.result.get('license_count_compile')).toEqual(7);
        expect(outputs.result.get('license_count_import')).toEqual(0);
        expect(outputs.result.get('license_count_provided')).toEqual(0);
        expect(outputs.result.get('license_count_runtime')).toEqual(0);
        expect(outputs.result.get('license_count_system')).toEqual(0);
        expect(outputs.result.get('license_count_test')).toEqual(3);
        expect(outputs.result.get('license_list')).toEqual('AGPL:3, Apache License:2.0, BSD:3, CPE:1, EDL:1.0, EPL:1.0, EPL:2.0, GPL:2, LGPL:1, MIT:1');
        expect(outputs.result.get('license_limited_list')).toEqual('AGPL:3, EPL:1.0, EPL:2.0, GPL:2, LGPL:1');
        expect(outputs.errors.length).toEqual(0);
    });
});

test('Test on wrapper_17 dir with scope excludes', () => {
    let outputs = main.run(workDir, -1, null, null, null, 'import, provided, runtime, system, test', null);
    withResultLogOnFailure(outputs, () => {
        expect(outputs.result.get('scopes')).toEqual('compile');
        expect(outputs.result.get('scopes_all')).toEqual('compile, import, provided, runtime, system, test');

        expect(outputs.result.get('dependency_count')).toEqual(34);
        expect(outputs.result.get('dependency_count_compile')).toEqual(34);
        expect(outputs.result.get('dependency_count_import')).toEqual(0);
        expect(outputs.result.get('dependency_count_provided')).toEqual(0);
        expect(outputs.result.get('dependency_count_runtime')).toEqual(0);
        expect(outputs.result.get('dependency_count_system')).toEqual(0);
        expect(outputs.result.get('dependency_count_test')).toEqual(0);

        expect(outputs.result.get('license_count')).toEqual(7);
        expect(outputs.result.get('license_count_compile')).toEqual(7);
        expect(outputs.result.get('license_count_import')).toEqual(0);
        expect(outputs.result.get('license_count_provided')).toEqual(0);
        expect(outputs.result.get('license_count_runtime')).toEqual(0);
        expect(outputs.result.get('license_count_system')).toEqual(0);
        expect(outputs.result.get('license_count_test')).toEqual(0);
        expect(outputs.result.get('license_list')).toEqual('Apache License:2.0, CPE:1, EPL:1.0, EPL:2.0, GPL:2, LGPL:1, MIT:1');
        expect(outputs.result.get('license_limited_list')).toEqual('EPL:1.0, EPL:2.0, GPL:2, LGPL:1');
        expect(outputs.errors.length).toEqual(0);
    });
});

test('preserves Maven coordinates and URLs in filters and reports', () => {
    const output = path.join(workDir, 'license reports');
    const coordinate = 'ch.qos.logback:logback-classic:1.4.5';
    const outputs = main.run(workDir, -1, null, ':logback-classic:', output, 'test,import,provided,runtime,system', true);
    expect(outputs.errors).toEqual([`Dependency [${coordinate}] matches the failDependencyRegex`]);
    expect(outputs.result.get('dependency_list')).toContain(coordinate);
    const dependencies = JSON.parse(fs.readFileSync(path.join(output, 'dependencies.json'), 'utf8'));
    expect(dependencies).toContainEqual(expect.objectContaining({
        line: coordinate, artifact: 'logback-classic', url: 'http://logback.qos.ch/logback-classic'
    }));
    const licenses = fs.readFileSync(path.join(output, 'licenses.xml'), 'utf8');
    expect(licenses).toContain('<scope>compile</scope>');
    expect(licenses).not.toContain('<version>compile</version>');
});

test('leaves reports and badges intact when Maven fails', () => {
    const project = workDir;
    const report = path.join(project, 'licenses.json');
    const badges = path.join(project, 'ShieldDemo.md');
    const original = fs.readFileSync(badges, 'utf8');
    fs.writeFileSync(report, '[{"name":"MIT"}]');
    fs.writeFileSync(path.join(project, 'pom.xml'), '<project>');

    const outputs = main.run(project, -1, null, null, '.', null, true);

    expect(outputs.errors).toHaveLength(1);
    expect(JSON.parse(outputs.result.get('errors'))).toEqual(outputs.errors);
    expect(fs.readFileSync(report, 'utf8')).toBe('[{"name":"MIT"}]');
    expect(fs.readFileSync(badges, 'utf8')).toBe(original);
});

test('preserves special characters in each report format and accepts dependencies without URLs', () => {
    const project = workDir;
    const pom = path.join(project, 'pom.xml');
    fs.writeFileSync(pom, fs.readFileSync(pom, 'utf8').replace('<properties>',
        '<properties><license.fileTemplate>${basedir}/third-party.ftl</license.fileTemplate>'));
    fs.writeFileSync(path.join(project, 'third-party.ftl'), [
        '(Example"A"&B|C) Library (sample:my-lib:1.0-rc1 - https://example.org/a-b?x=1&y=2)',
        '(MIT) Local (sample:local:2.0)'
    ].join('\n'));

    const outputs = main.run(project, -1, null, null, '.', 'test,import,provided,runtime,system', true);

    expect(outputs.errors).toEqual([]);
    expect(outputs.result.get('dependency_list')).toEqual('sample:local:2.0, sample:my-lib:1.0-rc1');
    const report = (file: string) => fs.readFileSync(path.join(project, file), 'utf8');
    expect(report('dependencies.xml')).toContain('https://example.org/a-b?x=1&amp;y=2');
    expect(report('licenses.xml')).toContain('Example"A"&amp;B|C');
    expect(report('licenses.csv')).toContain('Example""A""&B|C');
    expect(report('dependencies.csv')).toContain('Example""A""&B|C');
    expect(report('licenses.md')).toContain('B\\|C');
    expect(report('dependencies.md')).toContain('B\\|C');
});

test('Test on wrapper_17 dir with fail regex', () => {
    let outputs = main.run(workDir, -1, 'AGPL', 'itextpdf', null, 'compile, import, provided, runtime, system', null);
    withResultLogOnFailure(outputs, () => {
        expect(outputs.errors[0]).toEqual('License [AGPL:3] for dependency [com.itextpdf:itextpdf:5.5.0] matches the failLicenseRegex');
        expect(outputs.errors[1]).toEqual('Dependency [com.itextpdf:itextpdf:5.5.0] matches the failDependencyRegex');
        expect(outputs.errors.length).toEqual(2);
        expect(outputs.result.get('scopes')).toEqual('test');
        expect(outputs.result.get('scopes_all')).toEqual('compile, import, provided, runtime, system, test');

        expect(outputs.result.get('dependency_count')).toEqual(29);
        expect(outputs.result.get('dependency_count_compile')).toEqual(0);
        expect(outputs.result.get('dependency_count_import')).toEqual(0);
        expect(outputs.result.get('dependency_count_provided')).toEqual(0);
        expect(outputs.result.get('dependency_count_runtime')).toEqual(0);
        expect(outputs.result.get('dependency_count_system')).toEqual(0);
        expect(outputs.result.get('dependency_count_test')).toEqual(29);

        expect(outputs.result.get('license_count')).toEqual(6);
        expect(outputs.result.get('license_count_compile')).toEqual(0);
        expect(outputs.result.get('license_count_import')).toEqual(0);
        expect(outputs.result.get('license_count_provided')).toEqual(0);
        expect(outputs.result.get('license_count_runtime')).toEqual(0);
        expect(outputs.result.get('license_count_system')).toEqual(0);
        expect(outputs.result.get('license_count_test')).toEqual(6);
        expect(outputs.result.get('license_list')).toEqual('AGPL:3, Apache License:2.0, BSD:3, EDL:1.0, EPL:2.0, MIT:1');
        expect(outputs.result.get('license_limited_list')).toEqual('AGPL:3, EPL:2.0');
    });
});

test('Test on wrapper_17 dir with different output dir', () => {
    const output = path.join('docs', 'licenses $USD');
    let outputs = main.run(workDir, -1, null, null, output, 'compile, import, provided, runtime, system', null);
    withResultLogOnFailure(outputs, () => {
        expect(outputs.result.get('scopes')).toEqual('test');
        expect(outputs.result.get('scopes_all')).toEqual('compile, import, provided, runtime, system, test');
        expect(outputs.result.get('output-dir')).toEqual(path.join(workDir, output));
        expect(outputs.result.get('dependency_count')).toEqual(29);
        expect(outputs.result.get('license_count')).toEqual(6);
        expect(outputs.errors.length).toEqual(0);
    });
});

test('rejects a stale report when Maven skips license generation', () => {
    const project = workDir;
    const pom = path.join(project, 'pom.xml');
    fs.writeFileSync(pom, fs.readFileSync(pom, 'utf8').replace('<properties>',
        '<properties><license.skipAddThirdParty>true</license.skipAddThirdParty>'));
    fs.writeFileSync(path.join(project, 'compile.raw'), 'stale report');

    const outputs = main.run(project, -1, null, null, '.', 'test,import,provided,runtime,system', true);

    expect(outputs.errors).toHaveLength(1);
    expect(outputs.errors[0]).toContain('compile.raw');
    expect(fs.existsSync(path.join(project, 'licenses.json'))).toBe(false);
});

test('Test isEmpty', () => {
    expect(isEmpty(null)).toEqual(true);
    expect(isEmpty(undefined)).toEqual(true);
    expect(isEmpty("")).toEqual(true);
    expect(isEmpty("false")).toEqual(false);
    expect(isEmpty("true")).toEqual(false);
    expect(isEmpty(true)).toEqual(false);
    expect(isEmpty(false)).toEqual(false);
    expect(isEmpty(0)).toEqual(false);
    expect(isEmpty(1)).toEqual(false);
});

function withResultLogOnFailure(outputs: { result: Map<string, unknown> }, runAsserts: () => void) {
    try {
        runAsserts();
    } catch (error) {
        console.log(JSON.stringify(Object.fromEntries(outputs.result), null, 4));
        throw error;
    }
}
