import {sqliteTable, text, integer, uniqueIndex} from 'drizzle-orm/sqlite-core';
export const files=sqliteTable('files',{
  serial:integer('serial').primaryKey({autoIncrement:true}), id:text('id').notNull().unique(),
  ownerId:text('owner_id').notNull(), sessionId:text('session_id'), kind:text('kind').notNull(),
  storageKey:text('storage_key').notNull().unique(), filename:text('filename').notNull(),
  bytes:integer('bytes').notNull(), sha256:text('sha256').notNull(), createdAt:text('created_at').notNull(),
});
export const documents=sqliteTable('documents',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),sourceFileId:text('source_file_id').notNull().references(()=>files.id),
  title:text('title').notNull(),pageCount:integer('page_count').notNull(),createdAt:text('created_at').notNull(),
});
export const writingSessions=sqliteTable('writing_sessions',{
  serial:integer('serial').primaryKey({autoIncrement:true}),id:text('id').notNull().unique(),
  ownerId:text('owner_id').notNull(),documentId:text('document_id').notNull().references(()=>documents.id),
  tokenHash:text('token_hash').notNull().unique(),expiresAt:text('expires_at').notNull(),
  status:text('status').notNull().default('draft'),revision:integer('revision').notNull().default(0),
  outputFileId:text('output_file_id').references(()=>files.id),createdAt:text('created_at').notNull(),savedAt:text('saved_at'),
  // Typed by the participant; with signer_serial (per researcher, assigned on first save) it names the file, e.g. 林小小_001.
  signerName:text('signer_name'),signerSerial:integer('signer_serial'),
});
// A reusable QR Code: every scan creates its own writing_sessions row (a fresh blank copy).
export const shareLinks=sqliteTable('share_links',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),documentId:text('document_id').notNull().references(()=>documents.id),
  tokenHash:text('token_hash').notNull().unique(),expiresAt:text('expires_at').notNull(),createdAt:text('created_at').notNull(),
});
export const inkStrokes=sqliteTable('ink_strokes',{
  id:text('id').primaryKey(),sessionId:text('session_id').notNull().references(()=>writingSessions.id),
  revision:integer('revision').notNull(),content:text('content').notNull(),createdAt:text('created_at').notNull(),
},t=>[uniqueIndex('ink_session_revision').on(t.sessionId,t.revision)]);
export const saveEvents=sqliteTable('save_events',{
  id:text('id').primaryKey(),sessionId:text('session_id').notNull().references(()=>writingSessions.id),
  requestKey:text('request_key').notNull(),revision:integer('revision').notNull(),status:text('status').notNull(),
  fileId:text('file_id').references(()=>files.id),createdAt:text('created_at').notNull(),error:text('error'),
},t=>[uniqueIndex('save_session_request').on(t.sessionId,t.requestKey)]);
