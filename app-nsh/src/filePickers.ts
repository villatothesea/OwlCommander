import * as fsp from "fs/promises";
import { platform } from "nsh";
import {
  FileDialog,
  type FileFilter,
  type OpenFileOptions,
  type OpenFolderOptions,
  type SaveFileOptions,
} from "nsh/desktop";

export interface PickSaveFileRequest {
  title?: string;
  buttonLabel?: string;
  directory?: string;
  /** Suggested file name (e.g. "checksums.sha256"). */
  defaultName?: string;
  /** Alias for defaultName matching nsh SaveFileOptions. */
  fileName?: string;
  filters?: FileFilter[];
}

export interface MockFileDialogHandler {
  openFolder?: (options?: OpenFolderOptions) => Promise<string | null> | string | null;
  openFile?: (options?: OpenFileOptions) => Promise<string | null> | string | null;
  saveFile?: (options?: SaveFileOptions) => Promise<string | null> | string | null;
  readTextFile?: (path: string) => Promise<string> | string;
  writeTextFile?: (path: string, content: string) => Promise<void> | void;
}

let mockHandler: MockFileDialogHandler | null = null;

/** Headless test hook: intercept FileDialog & picked-path file I/O without popping OS dialogs. */
export function setMockFileDialogHandler(handler: MockFileDialogHandler | null): void {
  mockHandler = handler;
}

export function getMockFileDialogHandler(): MockFileDialogHandler | null {
  return mockHandler;
}

function isUnavailablePlatformError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return (
    code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" ||
    platform.os === "web" ||
    platform.os === "android" ||
    platform.os === "ios"
  );
}

/** Native OS single-folder picker (`FileDialog.openFolder`). Returns null on cancel or unsupported platform. */
export async function pickFolderDialog(options?: OpenFolderOptions): Promise<string | null> {
  if (mockHandler?.openFolder) {
    return (await mockHandler.openFolder(options)) ?? null;
  }
  if (platform.os === "web" || platform.os === "android" || platform.os === "ios") {
    return null;
  }
  try {
    const cleanOpts: OpenFolderOptions = {};
    if (options?.title) cleanOpts.title = options.title;
    if (options?.buttonLabel) cleanOpts.buttonLabel = options.buttonLabel;
    if (options?.directory) cleanOpts.directory = options.directory;
    return await FileDialog.openFolder(cleanOpts);
  } catch (err) {
    if (isUnavailablePlatformError(err)) return null;
    throw err;
  }
}

/** Native OS single-file picker (`FileDialog.openFile`). Returns null on cancel or unsupported platform. */
export async function pickOpenFileDialog(options?: OpenFileOptions): Promise<string | null> {
  if (mockHandler?.openFile) {
    return (await mockHandler.openFile(options)) ?? null;
  }
  if (platform.os === "web" || platform.os === "android" || platform.os === "ios") {
    return null;
  }
  try {
    const cleanOpts: OpenFileOptions = {};
    if (options?.title) cleanOpts.title = options.title;
    if (options?.buttonLabel) cleanOpts.buttonLabel = options.buttonLabel;
    if (options?.directory) cleanOpts.directory = options.directory;
    if (options?.filters && options.filters.length > 0) cleanOpts.filters = options.filters;
    return await FileDialog.openFile(cleanOpts);
  } catch (err) {
    if (isUnavailablePlatformError(err)) return null;
    throw err;
  }
}

/** Native OS save-file picker (`FileDialog.saveFile`). Returns null on cancel or unsupported platform. */
export async function pickSaveFileDialog(options?: PickSaveFileRequest): Promise<string | null> {
  const nativeOpts: SaveFileOptions = {};
  if (options?.title) nativeOpts.title = options.title;
  if (options?.buttonLabel) nativeOpts.buttonLabel = options.buttonLabel;
  if (options?.directory) nativeOpts.directory = options.directory;
  const suggested = options?.fileName ?? options?.defaultName;
  if (suggested) nativeOpts.fileName = suggested;
  if (options?.filters && options.filters.length > 0) nativeOpts.filters = options.filters;

  if (mockHandler?.saveFile) {
    return (await mockHandler.saveFile(nativeOpts)) ?? null;
  }
  if (platform.os === "web" || platform.os === "android" || platform.os === "ios") {
    return null;
  }
  try {
    return await FileDialog.saveFile(nativeOpts);
  } catch (err) {
    if (isUnavailablePlatformError(err)) return null;
    throw err;
  }
}

/** Reads UTF-8 text from a user-picked file path (scoped single-file grant from FileDialog.openFile). */
export async function readPickedTextFile(path: string): Promise<string> {
  if (mockHandler?.readTextFile) {
    return await mockHandler.readTextFile(path);
  }
  return await fsp.readFile(path, "utf8");
}

/** Writes UTF-8 text to a user-picked save path (scoped single-file grant from FileDialog.saveFile). */
export async function writePickedTextFile(path: string, content: string): Promise<void> {
  if (mockHandler?.writeTextFile) {
    await mockHandler.writeTextFile(path, content);
    return;
  }
  await fsp.writeFile(path, content);
}
