import { and, eq, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder, alias } from 'drizzle-orm/pg-core';

import { bookFiles, books, collectionBooks, collections } from '../../db/schema';

const member = alias(collectionBooks, 'visible_collection_member');
const collection = alias(collections, 'visible_collection');
const contentFile = alias(bookFiles, 'visible_collection_content_file');

/**
 * Keeps the books that have a file and are in a collection the reader sees: their own, or a shared one.
 * Library access and content filters are left to the query this narrows.
 * `bookId` defaults to the books table and accepts any column holding a book id, such as a CTE's.
 */
export function inVisibleCollections(userId: number, bookId: SQLWrapper = books.id): SQL {
  const query = new QueryBuilder();
  const memberIds = query
    .select({ bookId: member.bookId })
    .from(member)
    .innerJoin(collection, eq(collection.id, member.collectionId))
    .where(or(eq(collection.userId, userId), eq(collection.isPublic, true)));
  const files = query
    .select({ one: sql`1` })
    .from(contentFile)
    .where(and(sql`${contentFile.bookId} = ${bookId}`, eq(contentFile.role, 'content')));
  return sql`(${bookId} in (${memberIds}) and exists (${files}))`;
}
