import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { mkdir } from 'fs/promises';
import { basename, join, resolve } from 'path';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { storageConfig } from '../../config/config';
import { CloudStorageSettings } from './cloud-storage.settings';
import { bookFolderKey, bookFolderName, folderName, libraryFolderKey } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';
import { StorageFoldersRepository, type BookFolderRow } from './storage-folders.repository';

const MAX_NAME_ATTEMPTS = 1000;

export interface BookNamingHint {
  title?: string | null;
  author?: string | null;
}

/**
 * One folder per library and one per book under <base>/libraries/. A folder's name is chosen once and
 * recorded, because object storage cannot rename a folder: later edits of a title, an author or a
 * library name leave it alone. Creating the folder in storage is best effort; the sync loop retries.
 */
@Injectable()
export class StorageFoldersService {
  private readonly logger = new Logger(StorageFoldersService.name);
  private readonly browseRoot: string;

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly repo: StorageFoldersRepository,
    @Inject(storageConfig.KEY) paths: ConfigType<typeof storageConfig>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {
    this.browseRoot = resolve(paths.libraryBrowseRoot);
  }

  private get base(): string {
    return this.settings.config.baseFolder;
  }

  keyOf(folder: Pick<BookFolderRow, 'libraryFolderName' | 'folderName'>): string {
    return bookFolderKey(this.base, folder.libraryFolderName, folder.folderName);
  }

  /** The local folder a new library gets; its last part becomes the library's folder name in storage. */
  async newLibraryPath(libraryName: string): Promise<string> {
    const path = join(this.browseRoot, await this.freeLibraryFolderName(libraryName));
    await mkdir(path, { recursive: true });
    return path;
  }

  private async freeLibraryFolderName(name: string): Promise<string> {
    for (let number = 1; number <= MAX_NAME_ATTEMPTS; number += 1) {
      const candidate = folderName(name, number === 1 ? '' : ` (${number})`);
      if (!(await this.repo.isLibraryFolderNameTaken(candidate))) return candidate;
    }
    throw new Error('No free folder name for this library');
  }

  async ensureLibraryFolder(libraryId: number): Promise<string | null> {
    let row = await this.repo.findLibraryFolder(libraryId);
    if (!row) {
      const library = await this.repo.findLibrary(libraryId);
      if (!library) return null;
      const name = await this.freeLibraryFolderName(library.path ? basename(library.path) : library.name);
      await this.repo.insertLibraryFolder(libraryId, name);
      row = await this.repo.findLibraryFolder(libraryId);
      if (!row) throw new Error(`Library ${libraryId} got no storage folder`);
    }
    if (!row.folderCreatedAt && (await this.createFolder(libraryFolderKey(this.base, row.folderName), `libraryId=${libraryId}`))) {
      await this.repo.markLibraryFolderReady(libraryId);
    }
    return row.folderName;
  }

  /** Null when the book is gone. `hint` names a book whose metadata has not been read yet. */
  async ensureBookFolder(bookId: number, hint?: BookNamingHint): Promise<BookFolderRow | null> {
    const book = await this.repo.findBookNaming(bookId);
    if (!book) return null;
    let folder = await this.repo.findBookFolder(bookId);
    if (!folder) {
      if ((await this.ensureLibraryFolder(book.libraryId)) === null) return null;
      const title = hint?.title?.trim() || book.title?.trim() || 'Untitled';
      await this.repo.insertBookFolder(bookId, book.libraryId, bookFolderName(bookId, title, hint?.author?.trim() || book.author));
      folder = await this.repo.findBookFolder(bookId);
    } else if (folder.libraryId !== book.libraryId) {
      if ((await this.ensureLibraryFolder(book.libraryId)) === null) return null;
      await this.repo.moveBookFolder(bookId, book.libraryId);
      folder = await this.repo.findBookFolder(bookId);
    }
    if (!folder) throw new Error(`Book ${bookId} got no storage folder`);
    if (!folder.ready && (await this.createFolder(this.keyOf(folder), `bookId=${bookId}`))) {
      await this.repo.markBookFolderReady(bookId);
      folder = { ...folder, ready: true };
    }
    return folder;
  }

  private async createFolder(key: string, ids: string): Promise<boolean> {
    if (!this.storage) return false;
    try {
      await this.storage.createFolder(key);
      return true;
    } catch (err) {
      this.logger.warn(`[cloud_storage.create_folder] [fail] ${ids} ${this.errorFields(err)} - folder not created, will be retried`);
      return false;
    }
  }

  /** Removes the folders themselves; files inside them are not touched. */
  async deleteFolders(keys: string[]): Promise<void> {
    if (!this.storage || keys.length === 0) return;
    try {
      await this.storage.delete(keys);
    } catch (err) {
      this.logger.warn(`[cloud_storage.delete_folders] [fail] count=${keys.length} ${this.errorFields(err)} - empty folders left in storage`);
    }
  }

  private errorFields(err: unknown): string {
    return `errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;
  }
}
