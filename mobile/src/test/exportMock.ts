/**
 * A fake file system and share sheet for Export Data (09 §6): `files` is what
 * is on the phone now, `shared` is every file handed to the share sheet.
 */
export const exportMock = {
  available: true,
  files: new Map<string, string>(),
  shared: [] as { uri: string; content: string | undefined; mimeType?: string }[],
};

export function resetExportMock(): void {
  exportMock.available = true;
  exportMock.files.clear();
  exportMock.shared = [];
}

const join = (parts: unknown[]) =>
  parts
    .map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri))
    .join('/');

export function mockFileSystemModule() {
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    private inside() {
      return [...exportMock.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`));
    }
    get exists() {
      return this.inside().length > 0;
    }
    create() {}
    delete() {
      this.inside().forEach((uri) => exportMock.files.delete(uri));
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    write(content: string) {
      exportMock.files.set(this.uri, content);
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache' } } };
}

export function mockSharingModule() {
  return {
    isAvailableAsync: async () => exportMock.available,
    shareAsync: async (uri: string, options?: { mimeType?: string }) => {
      exportMock.shared.push({
        uri,
        content: exportMock.files.get(uri),
        mimeType: options?.mimeType,
      });
    },
  };
}
