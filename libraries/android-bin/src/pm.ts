// cspell:ignore dont
// cspell:ignore instantapp
// cspell:ignore apks
// cspell:ignore versioncode
// cspell:ignore dexopt

import type {
    Adb,
    AdbNoneProtocolSpawner,
    AdbShellProtocolSpawner,
} from "@yume-chan/adb";
import { escapeArg } from "@yume-chan/adb";
import type { MaybeConsumable, ReadableStream } from "@yume-chan/stream-extra";
import { SplitStringStream, TextDecoderStream } from "@yume-chan/stream-extra";

import { Cmd } from "./cmd/index.js";
import type { Intent } from "./intent.js";
import { serializeIntent } from "./intent.js";
import type { Optional, SingleUser, SingleUserOrAll } from "./utils.js";
import { buildCommand } from "./utils.js";

export enum PackageManagerInstallLocation {
    Auto,
    InternalOnly,
    PreferExternal,
}

export enum PackageManagerInstallReason {
    Unknown,
    AdminPolicy,
    DeviceRestore,
    DeviceSetup,
    UserRequest,
}

interface OptionDefinition<T> {
    type: T;
    name: string;
    minApiLevel?: number;
    maxApiLevel?: number;
}

function option<T>(
    name: string,
    minApiLevel?: number,
    maxApiLevel?: number,
): OptionDefinition<T> {
    return {
        name,
        minApiLevel,
        maxApiLevel,
    } as OptionDefinition<T>;
}

// https://cs.android.com/android/platform/superproject/+/master:frameworks/base/services/core/java/com/android/server/pm/PackageManagerShellCommand.java;l=3046;drc=6d14d35d0241f6fee145f8e54ffd77252e8d29fd
const InstallOptionsDefinitions = {
    forwardLock: option<boolean>("-l", undefined, 28),
    replaceExisting: option<boolean>("-r", undefined, 27),
    skipExisting: option<boolean>("-R", 28),
    installerPackageName: option<string>("-i"),
    allowTest: option<boolean>("-t"),
    externalStorage: option<boolean>("-s", undefined, 28),
    internalStorage: option<boolean>("-f"),
    requestDowngrade: option<boolean>("-d"),
    grantRuntimePermissions: option<boolean>("-g", 23),
    restrictPermissions: option<boolean>("--restrict-permissions", 29),
    doNotKill: option<boolean>("--dont-kill"),
    originatingUri: option<string>("--originating-uri"),
    referrerUri: option<string>("--referrer"),
    inheritFrom: option<string>("-p", 24),
    packageName: option<string>("--pkg", 28),
    abi: option<string>("--abi", 21),
    instantApp: option<boolean>("--ephemeral", 24),
    full: option<boolean>("--full", 26),
    preload: option<boolean>("--preload", 28),
    user: option<SingleUserOrAll>("--user", 21),
    installLocation: option<PackageManagerInstallLocation>(
        "--install-location",
        24,
    ),
    installReason: option<PackageManagerInstallReason>("--install-reason", 29),
    updateOwnership: option<boolean>("--update-ownership", 34),
    forceUuid: option<string>("--force-uuid", 24),
    forceSdk: option<number>("--force-sdk", 24),
    apex: option<boolean>("--apex", 29),
    forceNonStaged: option<boolean>("--force-non-staged", 31),
    multiPackage: option<boolean>("--multi-package", 29),
    staged: option<boolean>("--staged", 29),
    nonStaged: option<boolean>("--non-staged", 35),
    forceQueryable: option<boolean>("--force-queryable", 30),
    enableRollback: option<boolean | number>("--enable-rollback", 29),
    rollbackImpactLevel: option<number>("--rollback-impact-level", 35),
    wait: option<boolean | number>("--wait", 30, 30),
    noWait: option<boolean>("--no-wait", 30, 30),
    stagedReadyTimeout: option<number>("--staged-ready-timeout", 31),
    skipVerification: option<boolean>("--skip-verification", 30),
    skipEnable: option<boolean>("--skip-enable", 34),
    bypassLowTargetSdkBlock: option<boolean>(
        "--bypass-low-target-sdk-block",
        34,
    ),
    ignoreDexoptProfile: option<boolean>("--ignore-dexopt-profile", 35),
    packageSource: option<number>("--package-source", 35),
    dexoptCompilerFilter: option<string>("--dexopt-compiler-filter", 35),
    disableAutoInstallDependencies: option<boolean>(
        "--disable-auto-install-dependencies",
        36,
    ),
} as const;

const InstallExistingOptionsDefinitions = {
    user: option<SingleUser>("--user"),
    wait: option<boolean>("--wait", 29),
    restrictPermissions: option<boolean>("--restrict-permissions", 29),
} as const;

const ListPackagesOptionsMap: Record<
    keyof PackageManager.ListPackagesOptions,
    string
> = {
    listDisabled: "-d",
    listEnabled: "-e",
    showSourceDir: "-f",
    showInstaller: "-i",
    listSystem: "-s",
    showUid: "-U",
    listThirdParty: "-3",
    showVersionCode: "--show-versioncode",
    listApexOnly: "--apex-only",
    user: "--user",
    uid: "--uid",
    filter: "",
};

const UninstallOptionsMap: Record<
    keyof PackageManager.UninstallOptions,
    string
> = {
    keepData: "-k",
    user: "--user",
    versionCode: "--versionCode",
    splitNames: "",
};

const ResolveActivityOptionsMap: Partial<
    Record<keyof PackageManager.ResolveActivityOptions, string>
> = {
    user: "--user",
};

const SetEnabledSettingOptionsMap: Partial<
    Record<keyof PackageManager.SetEnabledSettingOptions, string>
> = {
    user: "--user",
};

function buildCommandLineWithDefinitions<T>(
    subCommand: string,
    options: Partial<T> | undefined,
    definitions: Partial<Record<keyof T, OptionDefinition<unknown>>>,
    apiLevel: number | undefined,
): string[] {
    const commandLine = [PackageManager.ServiceName, subCommand];

    if (!options) {
        return commandLine;
    }

    for (const [key, value] of Object.entries(options)) {
        if (value === undefined || value === null) {
            continue;
        }

        const option = definitions[key as keyof T];
        if (option === undefined) {
            // Ignore unknown options like most JS and DOM APIs.
            // TypeScript checker can prevent most of these cases
            continue;
        }

        if (apiLevel !== undefined) {
            // Ignore unsupported options for ease of use.
            // Callers can check API level themselves for more advanced handling if needed.
            if (
                option.minApiLevel !== undefined &&
                apiLevel < option.minApiLevel
            ) {
                continue;
            }
            if (
                option.maxApiLevel !== undefined &&
                apiLevel > option.maxApiLevel
            ) {
                continue;
            }
        }

        switch (typeof value) {
            case "boolean":
                if (value) {
                    commandLine.push(option.name);
                }
                break;
            case "number":
                commandLine.push(option.name, value.toString());
                break;
            case "string":
                commandLine.push(option.name, value);
                break;
            default:
                throw new Error(
                    `Unsupported type for option ${key}: ${typeof value}`,
                );
        }
    }

    return commandLine;
}

function buildInstallCommandLine(
    subCommand: string,
    options: PackageManager.InstallOptions | undefined,
    apiLevel: number | undefined,
): string[] {
    const commandLine = buildCommandLineWithDefinitions(
        subCommand,
        options,
        InstallOptionsDefinitions,
        apiLevel,
    );

    if (!options?.skipExisting) {
        /*
         * | behavior             | previous version     | modern version       |
         * | -------------------- | -------------------- | -------------------- |
         * | replace existing app | requires `-r`        | default behavior [1] |
         * | skip existing app    | default behavior [2] | requires `-R`        |
         *
         * [1]: `-r` recognized but ignored
         * [2]: `-R` not recognized but ignored
         *
         * So adding `-r` when `skipExisting` is `false` works across all versions.
         */
        commandLine.push("-r");
    }

    return commandLine;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type SpawnedProcess =
    | {
          shellProtocol: true;
          process: ReturnType<AdbShellProtocolSpawner>;
      }
    | {
          shellProtocol: false;
          process: ReturnType<AdbNoneProtocolSpawner>;
      };

export class PackageManager {
    static readonly ServiceName = "package";
    static readonly CommandName = "pm";

    static readonly PackageListItemPrefix = "package:";

    static consumePrefix(line: string, prefix: string) {
        if (line.startsWith(prefix)) {
            return line.substring(prefix.length);
        }
        return undefined;
    }

    static parsePackageListItem(line: string): PackageManager.PackageInfo {
        line = line.substring(PackageManager.PackageListItemPrefix.length);

        let packageName: string;
        let sourceDir: string | undefined;
        let versionCode: number | undefined;
        let installer: string | undefined;
        let uid: number | undefined;

        // The output format is easier to parse in backwards
        let index = line.indexOf(" uid:");
        if (index !== -1) {
            uid = Number.parseInt(line.substring(index + " uid:".length), 10);
            line = line.substring(0, index);
        }

        index = line.indexOf(" installer=");
        if (index !== -1) {
            installer = line.substring(index + " installer=".length);
            line = line.substring(0, index);
        }

        index = line.indexOf(" versionCode:");
        if (index !== -1) {
            versionCode = Number.parseInt(
                line.substring(index + " versionCode:".length),
                10,
            );
            line = line.substring(0, index);
        }

        // `sourceDir` may contain `=` characters
        // (because in newer Android versions it's a base64 string of encrypted package name),
        // so use `lastIndexOf`
        index = line.lastIndexOf("=");
        if (index !== -1) {
            sourceDir = line.substring(0, index);
            packageName = line.substring(index + "=".length);
        } else {
            packageName = line;
        }

        return {
            packageName,
            sourceDir,
            versionCode,
            installer,
            uid,
        };
    }

    readonly #adb: Adb;
    readonly #apiLevel: number | undefined;
    readonly #cmd: Cmd;

    constructor(adb: Adb, apiLevel?: number) {
        this.#adb = adb;
        this.#apiLevel = apiLevel;
        this.#cmd = new Cmd(adb, PackageManager.CommandName);
    }

    #spawnPm(commandLine: string[]): SpawnedProcess {
        commandLine[0] = PackageManager.CommandName;

        const shellProtocol = this.#adb.subprocess.shellProtocol;
        if (shellProtocol) {
            return {
                shellProtocol: true,
                process: shellProtocol.spawn(commandLine.map(escapeArg)),
            };
        }

        return {
            shellProtocol: false,
            process: this.#adb.subprocess.noneProtocol.spawn(
                commandLine.map(escapeArg),
            ),
        };
    }

    /**
     * Chooses whether to use `pm` or `cmd` based on the API level.
     * @param commandLine The command and args for `cmd`
     * @param cmdApiLevel The minimal API level to use `cmd`
     * @returns The spawned process
     */
    #spawn(commandLine: string[], cmdApiLevel?: number): SpawnedProcess {
        // For compatibility, if `#apiLevel` is not set, always use `pm`
        if (
            cmdApiLevel !== undefined &&
            (this.#apiLevel === undefined || this.#apiLevel < cmdApiLevel)
        ) {
            return this.#spawnPm(commandLine);
        }

        const shellProtocol = this.#cmd.shellProtocol;
        if (shellProtocol) {
            return {
                shellProtocol: true,
                process: shellProtocol.spawn(commandLine),
            };
        }

        return {
            shellProtocol: false,
            process: this.#cmd.noneProtocol!.spawn(commandLine),
        };
    }

    async *splitLines(
        spawned: SpawnedProcess,
    ): AsyncGenerator<string, undefined, undefined> {
        let stream: ReadableStream<Uint8Array>;
        if (spawned.shellProtocol) {
            stream = (await spawned.process).stdout;
        } else {
            stream = (await spawned.process).output;
        }

        const lines = stream
            .pipeThrough(new TextDecoderStream())
            .pipeThrough(new SplitStringStream("\n", { trim: true }));

        yield* lines;
    }

    async #checkResult(
        spawned: SpawnedProcess,
        checkOutput?: (output: string) => boolean,
        stdin?: ReadableStream<MaybeConsumable<Uint8Array>>,
    ): Promise<string> {
        const waitOptions = stdin ? { stdin } : undefined;

        if (spawned.shellProtocol) {
            const { stdout, stderr, exitCode } = await spawned.process
                .wait(waitOptions)
                .toString();
            if (exitCode !== 0) {
                const output = [stdout.trim(), stderr.trim()]
                    .filter(Boolean)
                    .join("\n");
                throw new Error(output);
            }
            return stdout.trim();
        }

        const output = (
            await spawned.process.wait(waitOptions).toString()
        ).trim();
        if (checkOutput && !checkOutput(output)) {
            throw new Error(output);
        }
        return output;
    }

    /**
     * Install the apk file.
     *
     * @param apks Path to the apk file. It must exist on the device. On Android 10 and lower, only one apk can be specified.
     */
    async install(
        apks: readonly string[],
        options?: PackageManager.InstallOptions,
    ): Promise<void> {
        const commandLine = buildInstallCommandLine(
            "install",
            options,
            this.#apiLevel,
        );

        // WIP: old version of pm doesn't support multiple apks
        for (const apk of apks) {
            commandLine.push(apk);
        }

        // `cmd` can't access files in `/data/local/tmp`
        // (and many other places) due to SELinux policies,
        // so installing from files must still use `pm`.
        await this.#checkResult(
            this.#spawnPm(commandLine),
            (output) => output === "Success",
        );
    }

    async pushAndInstallStream(
        stream: ReadableStream<MaybeConsumable<Uint8Array>>,
        options?: PackageManager.InstallOptions,
    ): Promise<void> {
        const fileName = Math.random().toString().substring(2);
        const filePath = `/data/local/tmp/${fileName}.apk`;

        await this.#adb.sync.write({
            path: filePath,
            readable: stream,
        });

        try {
            await this.install([filePath], options);
        } finally {
            await this.#adb.rm(filePath);
        }
    }

    async installStream(
        size: number | bigint,
        stream: ReadableStream<MaybeConsumable<Uint8Array>>,
        options?: PackageManager.InstallOptions,
    ): Promise<void> {
        // Streaming install was added in Android 7.
        // First check API level,
        // If not available, infer from `cmd` support (which was also added in Android 7).
        if (
            (this.#apiLevel !== undefined && this.#apiLevel < 24) ||
            this.#cmd.noneProtocol!.mode === Cmd.Mode.Fallback
        ) {
            // Fall back to push file then install
            await this.pushAndInstallStream(stream, options);
            return;
        }

        const commandLine = buildInstallCommandLine(
            "install",
            options,
            this.#apiLevel,
        );
        commandLine.push("-S", size.toString());

        await this.#checkResult(
            this.#spawn(commandLine),
            (output) => output === "Success",
            stream,
        );
    }

    async *listPackages(
        options?: Optional<PackageManager.ListPackagesOptions>,
    ): AsyncGenerator<PackageManager.PackageInfo, void, void> {
        const commandLine = buildCommand(
            [PackageManager.ServiceName, "list", "packages"],
            options,
            ListPackagesOptionsMap,
        );

        if (options?.filter) {
            commandLine.push(options.filter);
        }

        for await (const line of this.splitLines(this.#spawn(commandLine))) {
            const afterPrefix = PackageManager.consumePrefix(
                line,
                PackageManager.PackageListItemPrefix,
            );

            if (!afterPrefix) {
                continue;
            }

            yield PackageManager.parsePackageListItem(afterPrefix);
        }
    }

    /**
     * Gets APK file paths for a package.
     *
     * On supported Android versions, all split APKs are included.
     * @param packageName The package name to query
     * @param options The user ID to query
     * @returns An array of APK file paths
     */
    async getPackageSources(
        packageName: string,
        options?: {
            /**
             * The user ID to query
             */
            user?: number | undefined;
        },
    ): Promise<string[]> {
        // `pm path` and `pm -p` are similar,
        // but `pm path` allows an optional `--user` option.
        const commandLine = [PackageManager.ServiceName, "path"];

        if (options?.user !== undefined) {
            commandLine.push("--user", options.user.toString());
        }

        commandLine.push(packageName);

        // Android 7 and 8 support `cmd package` but not `cmd package path` command
        const spawned = this.#spawn(commandLine, 28);

        const result: string[] = [];
        for await (const line of this.splitLines(spawned)) {
            const afterPrefix = PackageManager.consumePrefix(
                line,
                PackageManager.PackageListItemPrefix,
            );

            if (!afterPrefix) {
                continue;
            }

            result.push(afterPrefix);
        }

        return result;
    }

    async uninstall(
        packageName: string,
        options?: Optional<PackageManager.UninstallOptions>,
    ): Promise<void> {
        const commandLine = buildCommand(
            [PackageManager.ServiceName, "uninstall"],
            options,
            UninstallOptionsMap,
        );

        commandLine.push(packageName);

        if (options?.splitNames) {
            for (const splitName of options.splitNames) {
                commandLine.push(splitName);
            }
        }

        await this.#checkResult(
            this.#spawn(commandLine),
            (output) => output === "Success",
        );
    }

    /**
     * Restores a previously uninstalled package without reinstalling its APK
     * (`pm install-existing`).
     */
    async installExisting(
        packageName: string,
        options?: Optional<PackageManager.InstallExistingOptions>,
    ): Promise<void> {
        const commandLine = buildCommandLineWithDefinitions(
            "install-existing",
            options,
            InstallExistingOptionsDefinitions,
            this.#apiLevel,
        );
        commandLine.push(packageName);

        // Android 7 supports `cmd package` but not `cmd package install-existing`
        const spawned = this.#spawn(commandLine, 26);

        await this.#checkResult(spawned, (output) =>
            new RegExp(
                `^Package ${escapeRegExp(packageName)} installed for user: .+$`,
            ).test(output),
        );
    }

    async #setEnabledSetting(
        command: "disable-user" | "enable",
        packageName: string,
        options?: Optional<PackageManager.SetEnabledSettingOptions>,
    ): Promise<void> {
        if (
            this.#apiLevel !== undefined &&
            this.#apiLevel < 28 &&
            typeof options?.user === "string"
        ) {
            throw new Error(
                "Only numeric user IDs are supported before API level 28",
            );
        }

        const commandLine = buildCommand(
            [PackageManager.ServiceName, command],
            options,
            SetEnabledSettingOptionsMap,
        );
        commandLine.push(packageName);

        // Android 7 and 8 support `cmd package`
        // but not `cmd package enable` or `cmd package disable-user`
        const spawned = this.#spawn(commandLine, 28);

        await this.#checkResult(spawned, (output) => {
            const expected =
                command === "enable"
                    ? "new state: enabled"
                    : "new state: disabled-user";
            return output.includes(expected);
        });
    }

    /**
     * Disables a package for a user (`pm disable-user`).
     *
     * Only changes the enabled state for the specified user, not the whole
     * device. Use {@link enable} to enable it again.
     */
    async disableUser(
        packageName: string,
        options?: Optional<PackageManager.SetEnabledSettingOptions>,
    ): Promise<void> {
        await this.#setEnabledSetting("disable-user", packageName, options);
    }

    /**
     * Enables a package for a user (`pm enable`).
     */
    async enable(
        packageName: string,
        options?: Optional<PackageManager.SetEnabledSettingOptions>,
    ): Promise<void> {
        await this.#setEnabledSetting("enable", packageName, options);
    }

    async resolveActivity(
        options: PackageManager.ResolveActivityOptions,
    ): Promise<string | undefined> {
        const commandLine = buildCommand(
            [PackageManager.ServiceName, "resolve-activity", "--components"],
            options,
            ResolveActivityOptionsMap,
        );

        for (const arg of serializeIntent(options.intent)) {
            commandLine.push(arg);
        }

        const output = await this.#checkResult(this.#spawn(commandLine));

        if (output === "No activity found") {
            return undefined;
        }

        return output;
    }

    /**
     * Creates a new install session.
     *
     * Install sessions are used to install apps with multiple splits, but it can also be used to install a single apk.
     *
     * Install sessions was added in Android 5.0 (API level 21).
     *
     * @param options Options for the install session
     * @returns ID of the new install session
     */
    async sessionCreate(
        options?: PackageManager.InstallOptions,
    ): Promise<number> {
        const commandLine = buildInstallCommandLine(
            "install-create",
            options,
            this.#apiLevel,
        );

        const output = await this.#checkResult(this.#spawn(commandLine));

        // The output format won't change to make it easier to parse
        // https://cs.android.com/android/platform/superproject/+/android-latest-release:frameworks/base/services/core/java/com/android/server/pm/PackageManagerShellCommand.java;l=1744;drc=e38fa24e5738513d721ec2d9fd2dd00f32e327c1
        const match = output.match(/\[(\d+)\]/);
        if (!match) {
            throw new Error(output);
        }

        return Number.parseInt(match[1]!, 10);
    }

    async sessionAddSplit(
        sessionId: number,
        splitName: string,
        path: string,
    ): Promise<void> {
        const commandLine: string[] = [
            PackageManager.CommandName,
            "install-write",
            sessionId.toString(),
            splitName,
            path,
        ];

        // Similar to `install`, must use `pm` so it can read `path`
        await this.#checkResult(this.#spawnPm(commandLine), (output) =>
            output.startsWith("Success"),
        );
    }

    async sessionAddSplitStream(
        sessionId: number,
        splitName: string,
        size: number | bigint,
        stream: ReadableStream<MaybeConsumable<Uint8Array>>,
    ): Promise<void> {
        const commandLine: string[] = [
            PackageManager.ServiceName,
            "install-write",
            "-S",
            size.toString(),
            sessionId.toString(),
            splitName,
            "-",
        ];

        await this.#checkResult(
            this.#spawn(commandLine),
            (output) => output.startsWith("Success"),
            stream,
        );
    }

    /**
     * Commit an install session.
     * @param sessionId ID of install session returned by `createSession`
     * @returns A `Promise` that resolves when the session is committed
     */
    async sessionCommit(sessionId: number): Promise<void> {
        const commandLine: string[] = [
            PackageManager.ServiceName,
            "install-commit",
            sessionId.toString(),
        ];

        // Android 7 did support `cmd package install-commit` command,
        // but it wrote the "Success" message to an incorrect output stream,
        // causing output matching to fail with an empty message
        await this.#checkResult(this.#spawn(commandLine, 26), (output) =>
            output.startsWith("Success"),
        );
    }

    async sessionAbandon(sessionId: number): Promise<void> {
        const commandLine: string[] = [
            PackageManager.ServiceName,
            "install-abandon",
            sessionId.toString(),
        ];
        await this.#checkResult(this.#spawn(commandLine), (output) =>
            output.startsWith("Success"),
        );
    }
}

export namespace PackageManager {
    export type InstallOptions = {
        [K in keyof typeof InstallOptionsDefinitions]?:
            (typeof InstallOptionsDefinitions)[K]["type"] | undefined;
    };

    export interface ListPackagesOptions {
        listDisabled: boolean;
        listEnabled: boolean;
        showSourceDir: boolean;
        showInstaller: boolean;
        listSystem: boolean;
        showUid: boolean;
        listThirdParty: boolean;
        showVersionCode: boolean;
        listApexOnly: boolean;
        user: SingleUserOrAll;
        uid: number;
        filter: string;
    }

    export interface PackageInfo {
        packageName: string;
        sourceDir?: string | undefined;
        versionCode?: number | undefined;
        installer?: string | undefined;
        uid?: number | undefined;
    }

    export interface UninstallOptions {
        keepData: boolean;
        user: SingleUserOrAll;
        versionCode: number;
        /**
         * Only remove the specified splits, not the entire app
         *
         * On Android 10 and lower, only one split name can be specified.
         */
        splitNames: readonly string[];
    }

    export interface SetEnabledSettingOptions {
        user: SingleUser;
    }

    export interface InstallExistingOptions {
        user: SingleUser;
        wait: boolean;
        restrictPermissions: boolean;
    }

    export interface ResolveActivityOptions {
        user?: SingleUserOrAll;
        intent: Intent;
    }
}

export class PackageManagerInstallSession {
    static async create(
        packageManager: PackageManager,
        options?: PackageManager.InstallOptions,
    ): Promise<PackageManagerInstallSession> {
        const id = await packageManager.sessionCreate(options);
        return new PackageManagerInstallSession(packageManager, id);
    }

    #packageManager: PackageManager;

    #id: number;
    get id(): number {
        return this.#id;
    }

    constructor(packageManager: PackageManager, id: number) {
        this.#packageManager = packageManager;
        this.#id = id;
    }

    addSplit(splitName: string, path: string): Promise<void> {
        return this.#packageManager.sessionAddSplit(this.#id, splitName, path);
    }

    addSplitStream(
        splitName: string,
        size: number | bigint,
        stream: ReadableStream<MaybeConsumable<Uint8Array>>,
    ): Promise<void> {
        return this.#packageManager.sessionAddSplitStream(
            this.#id,
            splitName,
            size,
            stream,
        );
    }

    /**
     * Commit this install session.
     * @returns A `Promise` that resolves when the session is committed
     */
    commit(): Promise<void> {
        return this.#packageManager.sessionCommit(this.#id);
    }

    abandon(): Promise<void> {
        return this.#packageManager.sessionAbandon(this.#id);
    }
}
