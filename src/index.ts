//https://github.com/actions/toolkit/tree/main/packages/
import fs, {PathOrFileDescriptor} from "fs";
import {execSync} from "child_process";
import {
    Dependency,
    isEmpty,
    License,
    replaceNullWithEmptyMap,
    ResultType,
    RunResult,
    ScopeResult,
    sortMap
} from './common_processing';
import path from "path";
import os from "os";
import {updateBadges} from "./badges_shield_updater";
import {saveToFiles} from "./license_writer";

const core = require('@actions/core');

const VERSION_PATTERN = /(\d+[\.*\d]*)/gmi
const LICENSE_NAME_PATTERN = /\(?([^\d\.\n\/\\),]+)/gmi
const AVAILABLE_SCOPES = ['compile', 'provided', 'runtime', 'test', 'system', 'import'];
const LICENSE_LIMIT_LIST = [
    'APL',
    'GPL',
    'AGPL',
    'MPL',
    'LGPL',
    'EPL',
    'EUPL',
    'CC-BY-SA',
    'CC-BY-NC',
    'Artistic[-azAZ09]*(?!1)\\d+',
]

if (require.main === module) {
    try {
        const workspace = process.env.GITHUB_WORKSPACE;
        const baseDir = workspace && fs.existsSync(workspace) ? workspace : process.cwd();
        const workDir = path.resolve(baseDir, core.getInput('work-dir'));
        let failLicenseRegex = core.getInput('fail-license-regex') || null;
        let failDependencyRegex = core.getInput('fail-dependency-regex') || null;
        const outputDir = core.getInput('output-dir');
        const deep = Number(core.getInput('deep') || '-1');
        if (!Number.isSafeInteger(deep) || deep < -1) {
            throw new Error('deep must be -1 or a non-negative integer');
        }
        let excludeScopes = core.getInput('exclude-scopes') || null;
        let nullToEmpty = core.getInput('null-to-empty') || null;

        let runResult = run(
            workDir,
            deep,
            failLicenseRegex,
            failDependencyRegex,
            outputDir,
            excludeScopes,
            !isEmpty(nullToEmpty) ? nullToEmpty.toLowerCase() === 'true' : true
        );
        let result = runResult.result;
        result.set('GITHUB_WORKSPACE', workspace || null);

        console.log(JSON.stringify(Object.fromEntries(sortMap(result)), null, 4));

        result.forEach((value, key) => {
            core.setOutput(key, value);
        });

        if (runResult.errors.length != 0) {
            let errorMessage = '';
            runResult.errors.forEach(error => {
                errorMessage += `${error}${os.EOL}`;
            });
            core.setFailed(errorMessage);
        }
    } catch (e) {
        if (typeof e === "string") {
            core.setFailed(e.toUpperCase());
        } else if (e instanceof Error) {
            core.setFailed(e.message);
        }
    }
}

function run(
    workDir: PathOrFileDescriptor,
    deep: number,
    failLicenseRegex: string | null,
    failDependencyRegex: string | null,
    outputDir: PathOrFileDescriptor,
    excludeScopes: string | null,
    nullToEmpty: boolean
): RunResult {
    //DEFAULTS
    const excluded = (excludeScopes || '').toLowerCase().split(',').map(scope => scope.trim()).filter(Boolean);
    if (!outputDir) {
        outputDir = path.join(workDir.toString(), 'target', 'maven-license-info-action');
    } else if (!path.isAbsolute(outputDir.toString())) {
        outputDir = path.join(workDir.toString(), outputDir.toString())
    }
    let result = new Map<string, ResultType>();
    result.set('work-dir', workDir.toString());
    result.set('fail-license-regex', failLicenseRegex);
    result.set('fail-dependency-regex', failDependencyRegex);
    result.set('output-dir', outputDir.toString());
    result.set('exclude-scopes', excluded.join(',') || null);
    result.set('null-to-empty', nullToEmpty);
    const destination = outputDir.toString();
    let staging: string | undefined;
    try {
        if (fs.readdirSync(workDir.toString()).length === 0) {
            throw new Error(`Empty work-dir [${workDir}] - nothing to process`);
        }
        fs.mkdirSync(destination, {recursive: true});
        staging = fs.mkdtempSync(path.join(destination, '.license-'));
        const scopes = AVAILABLE_SCOPES.filter(scope => !excluded.includes(scope));
        const scopeResult = getResultsForScopes(scopes, staging, workDir.toString());
        const licenses = scopeResult.licenses
            .filter((l, i, list) => i === list.findIndex(item => item.name === l.name && item.version === l.version))
            .sort((a, b) => a.toString().localeCompare(b.toString()));
        const dependencies = scopeResult.dependencies
            .filter((d, i, list) => i === list.findIndex(item => item.line === d.line))
            .sort((a, b) => a.line.localeCompare(b.line));
        const errors = checkDependencies(dependencies, failLicenseRegex, failDependencyRegex);

        // Replace files only after successful generation. Never write through an existing link.
        const reports = path.join(staging, 'reports');
        fs.mkdirSync(reports);
        saveToFiles(scopeResult, reports);
        for (const scope of scopes) {
            fs.renameSync(path.join(staging, `${scope}.raw`), path.join(destination, `${scope}.raw`));
        }
        for (const file of fs.readdirSync(reports)) {
            fs.renameSync(path.join(reports, file), path.join(destination, file));
        }
        setOutputs(result, licenses, dependencies);
        updateBadges(result, workDir, deep);
        result.set('errors', JSON.stringify(errors));
        return {result: sortMap(nullToEmpty ? replaceNullWithEmptyMap(result) : result), errors};
    } catch (error) {
        const errors = [error instanceof Error ? error.message : String(error)];
        result.set('errors', JSON.stringify(errors));
        return {result, errors};
    } finally {
        if (staging) fs.rmSync(staging, {recursive: true, force: true});
    }
}

function extractDependencies(line: string, scope: string): Dependency | undefined {
    const coordinates = line.match(/\(([^():\s]+:[^():\s]+:[^()\s]+)(?:\s+-\s+(.*))?\)\s*$/);
    if (!coordinates) {
        return undefined;
    }
    const dependency = new Dependency();
    dependency.scope = scope;
    dependency.line = coordinates[1];
    [dependency.group, dependency.artifact, dependency.version] = dependency.line.split(':');
    dependency.url = coordinates[2] || '';
    const matches = line.slice(0, coordinates.index).match(/\(.*?\)/g) || [];
    // (GPL2 w/ CPE)
    for (const licenseStr of matches.flatMap((item) => item.split('w/')).flatMap((item) => item.split('/'))) {
        let versions = licenseStr.match(VERSION_PATTERN);
        let licenseVersion = versions && versions.length > 0 ? versions[versions.length - 1] : '';
        let licenseNames = licenseStr.match(LICENSE_NAME_PATTERN);
        let licenseName = licenseNames && licenseNames.length > 0 ? licenseNames[0] : '';
        licenseName = licenseName.toLowerCase().endsWith(' v') ? licenseName.substring(0, licenseName.length - 2) : licenseName;
        if (
            //invalid licenses
            !licenseName.toLowerCase().includes('without dependencies')
            && !licenseName.toLowerCase().includes('aggregator')
            && !licenseName.includes('SpEL')
        ) {
            licenseName = toLicenseShortName(clearValue(licenseName))
            licenseVersion = clearValue(licenseVersion) || '1';
            dependency.licenses.push(new License(licenseName, licenseVersion, scope, isLicenseWithLimit(`${licenseName} ${licenseVersion}`)));
        }
    }
    return dependency;
}

function toLicenseShortName(licenseName: string): string {
    let words = licenseName.split(' ');
    //The Apache License => Apache License
    //The Apache Software License => Apache License
    words = words && words.length > 1 && words[0].trim().toLowerCase() === 'the' ? words.slice(1) : words;
    words = words && words.length > 2 && words[words.length - 2].trim().toLowerCase() === 'software' && words[words.length - 1].trim().toLowerCase() === 'license' ? words.filter((value) => value.trim().toLowerCase() !== 'software') : words;
    if (words && words.length > 1) {
        let hasFirstUpCaseWord = words[0] === words[0].toUpperCase();
        if (hasFirstUpCaseWord && words.length == 2 && words[1].trim().toLowerCase() === 'license') {
            //MIT License => MIT
            //BSD License => License
            return words[0];
        } else if (hasFirstUpCaseWord && words.length > 2) {
            //GNU Lesser General Public License => LGPL
            return words.slice(1).join('').replace(/[^A-Z]/g, '');
        } else if (!hasFirstUpCaseWord && words.length > 2) {
            //Eclipse Public License => EPL
            return words.join('').replace(/[^A-Z]/g, '');
        }
    }
    return words.join(' ');
}

function getLicenseList(dependencies: Dependency[]): License[] {
    let result = dependencies
        .flatMap((dep) => dep.licenses)
        .filter((license, index, self) =>
                index === self.findIndex((l) => (
                    l.name === license.name && l.version === license.version
                ))
        );
    return Object.values(result).sort((a, b) =>
        (a.name + a.version || '').localeCompare(b.name + b.version || '')
    );
}


function clearValue(input: string): string {
    input = input || '';
    input = input.replace('(', '').replace(')', '').trim();
    input = input.toLowerCase().endsWith(' v') ? input.substring(0, input.length - 2).trim() : input;
    return input.endsWith('-') ? input.substring(0, input.length - 1).trim() : input;
}

function checkDependencies(dependencies: Dependency[], failLicenseRegexStr: string | null, failDependencyRegexStr: string | null): string[] {
    const errors: string[] = [];
    const failLicenseRegex = failLicenseRegexStr ? new RegExp(failLicenseRegexStr) : null;
    const failDependencyRegex = failDependencyRegexStr ? new RegExp(failDependencyRegexStr) : null;
    dependencies.forEach((dep) => {
        dep.licenses.forEach((license) => {
            if (failLicenseRegex && failLicenseRegex.test(`${license.name}:${license.version}`)) {
                const value = `License [${license.name}:${license.version}] for dependency [${dep.line}] matches the failLicenseRegex`;
                errors.push(value);
            }
        });

        if (failDependencyRegex && failDependencyRegex.test(`${dep.line}`)) {
            const value = `Dependency [${dep.line}] matches the failDependencyRegex`;
            errors.push(value);
        }
    });

    return errors;
}

function isLicenseWithLimit(license: string) {
    for (const regexStr of LICENSE_LIMIT_LIST) {
        const regex = new RegExp(`${regexStr}`, 'i');
        if (regex.test(license)) {
            return true;
        }
    }
    return false;
}

function getResultsForScopes(scopes: string[], staging: string, workDir: string): ScopeResult {
    const result: ScopeResult = {dependencies: [], licenses: []};
    const windows = process.platform === 'win32';
    const wrapper = windows ? '.\\mvnw.cmd' : './mvnw';
    const maven = fs.existsSync(path.join(workDir, wrapper)) ? wrapper : 'mvn';
    // Expand the path as one quoted value, even when it contains spaces or dollar signs.
    const destination = windows ? '%MAVEN_LICENSE_OUTPUT%' : '$MAVEN_LICENSE_OUTPUT';
    for (const scope of scopes) {
        const otherScopes = AVAILABLE_SCOPES.filter(other => other !== scope).join(',');
        const filename = `${scope}.raw`;
        execSync(`${maven} license:add-third-party -U -Dlicense.outputDirectory="${destination}" -Dlicense.thirdPartyFilename=${filename} -Dlicense.excludedScopes=${otherScopes}`, {
            cwd: workDir,
            env: {...process.env, MAVEN_LICENSE_OUTPUT: staging},
            stdio: ['ignore', 'ignore', 'pipe'],
            timeout: 999999
        });
        const report = path.join(staging, filename);
        if (!fs.existsSync(report)) {
            throw new Error(`Maven did not generate ${filename}`);
        }
        const dependencies = fs.readFileSync(report, 'utf8').split(/\r?\n/)
            .map(line => extractDependencies(line, scope))
            .filter((dep): dep is Dependency => dep !== undefined);
        result.dependencies.push(...dependencies);
        result.licenses.push(...getLicenseList(dependencies));
    }
    return result;
}

function setOutputs(result: Map<string, ResultType>, licenses: License[], dependencies: Dependency[]) {
    console.log(`Saving results`)
    result.set('license_count', licenses.length);
    result.set('license_list', licenses.map(l => l.name + ':' + l.version || '').join(', '));
    result.set('license_limited_list', licenses.filter(l => l.isLimited).map(l => l.name + ':' + l.version || '').join(', '));
    result.set('license_count_limited', licenses.filter(l => l.isLimited).length);
    result.set('license_count_compile', licenses.filter(l => l.scope === 'compile').length);
    result.set('license_count_provided', licenses.filter(l => l.scope === 'provided').length);
    result.set('license_count_runtime', licenses.filter(l => l.scope === 'runtime').length);
    result.set('license_count_test', licenses.filter(l => l.scope === 'test').length);
    result.set('license_count_system', licenses.filter(l => l.scope === 'system').length);
    result.set('license_count_import', licenses.filter(l => l.scope === 'import').length);

    result.set('dependency_count', dependencies.length);
    result.set('dependency_list', dependencies.map(value => value.line).join(', '));
    result.set('dependency_count_compile', dependencies.filter(l => l.scope === 'compile').length);
    result.set('dependency_count_provided', dependencies.filter(l => l.scope === 'provided').length);
    result.set('dependency_count_runtime', dependencies.filter(l => l.scope === 'runtime').length);
    result.set('dependency_count_test', dependencies.filter(l => l.scope === 'test').length);
    result.set('dependency_count_system', dependencies.filter(l => l.scope === 'system').length);
    result.set('dependency_count_import', dependencies.filter(l => l.scope === 'import').length);

    result.set('scopes', licenses.map(l => l.scope).sort((a, b) => a.localeCompare(b)).filter((scope, i, arr) => i === 0 || arr[i - 1] !== scope).join(", "));
    result.set('scopes_all', [...AVAILABLE_SCOPES].sort((a, b) => a.localeCompare(b)).join(', '));
    console.log(`Saving results finish`)
}

module.exports = {run};
