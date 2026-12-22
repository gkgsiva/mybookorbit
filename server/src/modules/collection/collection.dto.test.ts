import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CollectionBooksDto } from './dto/collection-books.dto';
import { CreateCollectionDto } from './dto/create-collection.dto';
import { DiscoverBooksDto } from './dto/discover-books.dto';
import { ReorderCollectionsDto } from './dto/reorder-collections.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';

async function errorsFor<T extends object>(dtoClass: new () => T, value: Record<string, unknown>) {
  return validate(plainToInstance(dtoClass, value));
}

describe('Collection DTO validation', () => {
  describe('DiscoverBooksDto', () => {
    it('accepts up to 100 nested metadata items and rejects larger batches', async () => {
      const item = { libraryId: 1, title: 'Book', authors: ['Author'] };
      expect((await errorsFor(DiscoverBooksDto, { libraryId: 1, items: [item] })).length).toBe(0);
      expect((await errorsFor(DiscoverBooksDto, { libraryId: 1, items: Array.from({ length: 101 }, () => item) })).length).toBeGreaterThan(0);
      expect((await errorsFor(DiscoverBooksDto, { libraryId: 1, bookIds: [1, 2] })).length).toBe(0);
      expect(
        (await errorsFor(DiscoverBooksDto, { libraryId: 1, bookIds: Array.from({ length: 101 }, (_, index) => index + 1) })).length,
      ).toBeGreaterThan(0);
    });

    it('validates collection source identifiers as positive integers', async () => {
      const item = { libraryId: 1, title: 'Book', authors: ['Author'] };
      expect((await errorsFor(DiscoverBooksDto, { authorId: 2, seriesId: 3, items: [item] })).length).toBe(0);
      expect((await errorsFor(DiscoverBooksDto, { authorId: 0, items: [item] })).length).toBeGreaterThan(0);
      expect((await errorsFor(DiscoverBooksDto, { seriesId: 1.5, items: [item] })).length).toBeGreaterThan(0);
    });

    it('requires at least one discovery payload and validates ID values', async () => {
      const item = { libraryId: 1, title: 'Book', authors: ['Author'] };
      expect((await errorsFor(DiscoverBooksDto, {})).length).toBeGreaterThan(0);
      expect((await errorsFor(DiscoverBooksDto, { bookIds: [0] })).length).toBeGreaterThan(0);
      expect((await errorsFor(DiscoverBooksDto, { bookIds: [1], items: [item] })).length).toBe(0);
    });
  });

  describe('CreateCollectionDto', () => {
    it('accepts valid payloads and rejects empty names or missing icons', async () => {
      expect(
        (await errorsFor(CreateCollectionDto, { name: 'Favorites', icon: '⭐', description: 'Best books', isPublic: true, syncToKobo: true })).length,
      ).toBe(0);
      expect((await errorsFor(CreateCollectionDto, { name: '' })).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, {})).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, { name: 'Favorites' })).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, { name: 'Favorites', icon: '   ' })).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, { name: 'Favorites', icon: '⭐', isPublic: 'yes' })).length).toBeGreaterThan(0);
    });

    it('enforces field lengths', async () => {
      expect((await errorsFor(CreateCollectionDto, { name: 'a'.repeat(256) })).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, { name: 'x', icon: 'a'.repeat(101) })).length).toBeGreaterThan(0);
      expect((await errorsFor(CreateCollectionDto, { name: 'x', description: 'a'.repeat(1001) })).length).toBeGreaterThan(0);
    });
  });

  describe('UpdateCollectionDto', () => {
    it('allows partial updates but rejects empty names when provided', async () => {
      expect((await errorsFor(UpdateCollectionDto, {})).length).toBe(0);
      expect((await errorsFor(UpdateCollectionDto, { icon: '🧪' })).length).toBe(0);
      expect((await errorsFor(UpdateCollectionDto, { name: '' })).length).toBeGreaterThan(0);
      expect((await errorsFor(UpdateCollectionDto, { icon: '   ' })).length).toBeGreaterThan(0);
      expect((await errorsFor(UpdateCollectionDto, { icon: null })).length).toBeGreaterThan(0);
      expect((await errorsFor(UpdateCollectionDto, { isPublic: false })).length).toBe(0);
      expect((await errorsFor(UpdateCollectionDto, { isPublic: 1 })).length).toBeGreaterThan(0);
    });
  });

  describe('grid shape (issue #1926)', () => {
    it('accepts only the supported grid shapes, and rejects a null shape on update', async () => {
      const create = (coverAspectRatio: unknown) => errorsFor(CreateCollectionDto, { name: 'Listening', icon: 'Headphones', coverAspectRatio });
      expect((await create('1/1')).length).toBe(0);
      expect((await create('2/3')).length).toBe(0);
      expect((await create(undefined)).length).toBe(0);
      expect((await create('16/9')).length).toBeGreaterThan(0);

      expect((await errorsFor(UpdateCollectionDto, { coverAspectRatio: '1/1' })).length).toBe(0);
      expect((await errorsFor(UpdateCollectionDto, { coverAspectRatio: '1:1' })).length).toBeGreaterThan(0);
      // A null would otherwise reach the NOT NULL column as a 500 instead of a 400.
      expect((await errorsFor(UpdateCollectionDto, { coverAspectRatio: null })).length).toBeGreaterThan(0);
    });
  });

  describe('CollectionBooksDto', () => {
    it('requires non-empty positive integer book ids', async () => {
      expect((await errorsFor(CollectionBooksDto, { bookIds: [1, 2, 3] })).length).toBe(0);
      expect((await errorsFor(CollectionBooksDto, { bookIds: [] })).length).toBeGreaterThan(0);
      expect((await errorsFor(CollectionBooksDto, { bookIds: [1.5] })).length).toBeGreaterThan(0);
      expect((await errorsFor(CollectionBooksDto, { bookIds: [0] })).length).toBeGreaterThan(0);
      expect((await errorsFor(CollectionBooksDto, { bookIds: [-2] })).length).toBeGreaterThan(0);
    });
  });

  describe('ReorderCollectionsDto', () => {
    it('requires at least one order item and validates each item shape', async () => {
      expect((await errorsFor(ReorderCollectionsDto, { order: [{ id: 1, displayOrder: 0 }] })).length).toBe(0);
      expect((await errorsFor(ReorderCollectionsDto, { order: [] })).length).toBeGreaterThan(0);
      expect((await errorsFor(ReorderCollectionsDto, { order: [{ id: 0, displayOrder: 0 }] })).length).toBeGreaterThan(0);
      expect((await errorsFor(ReorderCollectionsDto, { order: [{ id: 1, displayOrder: -1 }] })).length).toBeGreaterThan(0);
    });
  });
});
