import { randomUUID } from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'fs/promises';
import { request as httpRequest } from 'http';
import { createServer } from 'net';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { Pool } from 'pg';

import { createEpubFixture } from './e2e/metadata-write/metadata-write-fixture-builder';

const SERVER_ROOT = resolve(__dirname, '..');
const UPLOAD_TEMP_ROOT = join(tmpdir(), 'bookorbit-upload-temp');
const TEST_TIMEOUT_MS = 300_000;

interface StartedServer {
  process: ChildProcess;
  appName: string;
  baseUrl: string;
  logs: string;
}

interface UploadSession {
  id: string;
  status: string;
  receivedBytes: number;
}

async function getFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to allocate a test server port');
  await new Promise<void>((resolveClose, reject) => server.close((error) => (error ? reject(error) : resolveClose())));
  return address.port;
}

async function startServer(databaseUrl: string, appDataPath: string, jwtSecret: string): Promise<StartedServer> {
  const port = await getFreePort();
  const appName = `bookorbit-recovery-${randomUUID()}`;
  const databaseUrlWithAppName = new URL(databaseUrl);
  databaseUrlWithAppName.searchParams.set('application_name', appName);
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: SERVER_ROOT,
    env: {
      ...process.env,
      APP_DATA_PATH: appDataPath,
      DATABASE_URL: databaseUrlWithAppName.toString(),
      HOST: '127.0.0.1',
      JWT_SECRET: jwtSecret,
      NODE_ENV: 'test',
      PORT: String(port),
      PGAPPNAME: appName,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const server: StartedServer = { process: child, appName, baseUrl: `http://127.0.0.1:${port}`, logs: '' };
  const capture = (chunk: Buffer) => {
    server.logs = `${server.logs}${chunk.toString()}`.slice(-20_000);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);

  try {
    await waitFor(
      async () => {
        if (child.exitCode !== null) throw new Error(`BookOrbit exited during startup:\n${server.logs}`);
        const response = await fetch(`${server.baseUrl}/api/v1/auth/setup-status`).catch(() => null);
        return response?.status === 200;
      },
      60_000,
      'BookOrbit server did not become ready',
    );
  } catch (error) {
    await stopServer(server);
    throw error;
  }

  return server;
}

async function stopServer(server: StartedServer): Promise<void> {
  const child = server.process;
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => child.once('exit', () => resolveExit()));
  child.kill('SIGKILL');
  await exited;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, failureMessage: string, intervalMs = 25): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, intervalMs));
  }
  throw new Error(failureMessage);
}

async function jsonRequest<T>(
  server: StartedServer,
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
  expectedStatuses = [200, 201, 202],
): Promise<T> {
  const response = await fetch(`${server.baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!expectedStatuses.includes(response.status)) {
    throw new Error(`${method} ${path} returned ${response.status}: ${text}`);
  }
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

async function createMetadataOnlyBook(server: StartedServer, token: string, libraryId: number, title: string): Promise<number> {
  const result = await jsonRequest<{ bookId: number }>(server, token, 'POST', '/api/v1/books/metadata-only', {
    libraryId,
    title,
    authors: ['Process Recovery Author'],
    description: 'Metadata must survive a process restart.',
    publishedYear: 2020,
  });
  return result.bookId;
}

async function createSession(
  server: StartedServer,
  token: string,
  bookId: number,
  filename: string,
  sizeBytes: number,
  idempotencyKey = randomUUID(),
): Promise<string> {
  const result = await jsonRequest<{ id: string }>(server, token, 'POST', '/api/v1/uploads', {
    filename,
    sizeBytes,
    idempotencyKey,
    target: { kind: 'existing_book', bookId },
    contentType: 'application/epub+zip',
  });
  return result.id;
}

async function uploadChunk(server: StartedServer, token: string, sessionId: string, filename: string, bytes: Buffer): Promise<void> {
  const boundary = `recovery-${randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="${filename}"\r\nContent-Type: application/epub+zip\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await fetch(`${server.baseUrl}/api/v1/uploads/${sessionId}/chunks`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'upload-offset': '0',
    },
    body,
  });
  if (response.status !== 201) throw new Error(`Upload chunk returned ${response.status}: ${await response.text()}`);
}

async function completeSession(server: StartedServer, token: string, sessionId: string): Promise<UploadSession> {
  return jsonRequest<UploadSession>(server, token, 'POST', `/api/v1/uploads/${sessionId}/complete`, undefined, [202]);
}

function startPartialChunk(server: StartedServer, token: string, sessionId: string, filename: string, bytes: Buffer): Promise<void> {
  const boundary = `partial-${randomUUID()}`;
  const request = httpRequest(`${server.baseUrl}/api/v1/uploads/${sessionId}/chunks`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'upload-offset': '0',
      'transfer-encoding': 'chunked',
    },
  });
  const settled = new Promise<void>((resolveSettled) => {
    request.once('error', () => resolveSettled());
    request.once('response', (response) => {
      response.resume();
      resolveSettled();
    });
  });
  request.write(
    `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="${filename}"\r\nContent-Type: application/epub+zip\r\n\r\n`,
  );
  void (async () => {
    try {
      for (let offset = 0; offset < bytes.length && !request.destroyed; offset += 64 * 1024) {
        if (!request.write(bytes.subarray(offset, Math.min(offset + 64 * 1024, bytes.length)))) {
          await new Promise<void>((resolveDrain) => request.once('drain', resolveDrain));
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
      }
      if (!request.destroyed) request.end(`\r\n--${boundary}--\r\n`);
    } catch {
      request.destroy();
    }
  })();
  return settled;
}

async function waitForProcessTempFile(pid: number, server: StartedServer): Promise<string> {
  const processTempPath = join(UPLOAD_TEMP_ROOT, String(pid));
  let found: string | undefined;
  await waitFor(
    async () => {
      if (server.process.exitCode !== null) throw new Error(`BookOrbit exited during partial upload:\n${server.logs}`);
      const entries = await readdir(processTempPath).catch(() => []);
      for (const entry of entries) {
        const path = join(processTempPath, entry);
        const info = await stat(path).catch(() => null);
        if (info && info.size > 0) {
          found = path;
          return true;
        }
      }
      return false;
    },
    15_000,
    'No in-progress upload temp file appeared',
  );
  return found!;
}

async function waitForDatabaseSleep(pool: Pool, appName: string): Promise<void> {
  await waitFor(
    async () => {
      const result = await pool.query('SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event = $2 LIMIT 1', [appName, 'PgSleep']);
      return result.rowCount === 1;
    },
    15_000,
    'The server did not reach the controlled database interruption point',
  );
}

async function assertFileExists(path: string): Promise<void> {
  await access(path);
}

async function findFiles(rootPath: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(rootPath, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(rootPath, entry.name);
    if (entry.isDirectory()) found.push(...(await findFiles(path)));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

async function assertStagingRemoved(path: string): Promise<void> {
  await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
}

async function dropRecoveryTriggers(pool: Pool): Promise<void> {
  await pool.query(`
    DROP TRIGGER IF EXISTS bookorbit_recovery_pause_book_file ON book_files;
    DROP FUNCTION IF EXISTS bookorbit_recovery_pause_book_file();
    DROP TRIGGER IF EXISTS bookorbit_recovery_pause_session ON upload_sessions;
    DROP FUNCTION IF EXISTS bookorbit_recovery_pause_session();
  `);
}

describe('upload adoption process restart recovery (e2e)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('recovers interrupted staging, retries uncommitted file moves, and finalizes committed attachments', async () => {
    const databaseUrl = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('E2E_DATABASE_URL or DATABASE_URL must point to a disposable database');

    const originalAppDataPath = process.env.APP_DATA_PATH;
    const originalJwtSecret = process.env.JWT_SECRET;
    const jwtSecret = `process-recovery-${randomUUID()}`;
    const rootPath = await mkdtemp(join(tmpdir(), 'bookorbit-process-recovery-'));
    const appDataPath = join(rootPath, 'app-data');
    const libraryPath = join(rootPath, 'library');
    await mkdir(appDataPath, { recursive: true });
    await mkdir(libraryPath, { recursive: true });

    const pool = new Pool({ connectionString: databaseUrl });
    const servers: StartedServer[] = [];
    let activeServer: StartedServer | undefined;
    let token: string | undefined;
    let libraryId: number | undefined;
    let bookIds: number[];
    const expectedFiles = new Map<number, Buffer>();

    try {
      activeServer = await startServer(databaseUrl, appDataPath, jwtSecret);
      servers.push(activeServer);

      const setup = await jsonRequest<{ accessToken: string }>(
        activeServer,
        null,
        'POST',
        '/api/v1/auth/setup',
        {
          username: `recovery-${randomUUID()}`,
          name: 'Process Recovery Admin',
          email: `recovery-${randomUUID()}@example.test`,
          password: `ProcessRecovery-${randomUUID()}-Pass1`,
        },
        [201],
      );
      token = setup.accessToken;

      const library = await jsonRequest<{ id: number }>(
        activeServer,
        token,
        'POST',
        '/api/v1/libraries',
        {
          name: `process-recovery-${randomUUID()}`,
          icon: 'library',
          folders: [libraryPath],
          watch: false,
          organizationMode: 'book_per_folder',
          allowedFormats: ['epub'],
        },
        [201],
      );
      libraryId = library.id;

      bookIds = await Promise.all(
        ['staging', 'receiving', 'pre-commit', 'post-commit'].map((stage) =>
          createMetadataOnlyBook(activeServer!, token!, library.id, `Recovery ${stage} ${randomUUID()}`),
        ),
      );

      const bigEpubPath = await createEpubFixture(rootPath, 'large-staging.epub', {
        title: 'Recovery staging retry',
        paddingBytes: 8 * 1024 * 1024,
      });
      const bigEpub = await readFile(bigEpubPath);
      const stagingIdempotencyKey = randomUUID();
      const stagingSessionId = await createSession(activeServer, token, bookIds[0]!, 'staging-retry.epub', bigEpub.length, stagingIdempotencyKey);
      const partialRequest = startPartialChunk(activeServer, token, stagingSessionId, 'staging-retry.epub', bigEpub);
      const stagingTempPath = await waitForProcessTempFile(activeServer.process.pid!, activeServer);
      const firstPid = activeServer.process.pid!;
      await stopServer(activeServer);
      await partialRequest;

      activeServer = await startServer(databaseUrl, appDataPath, jwtSecret);
      servers.push(activeServer);
      await expect(access(stagingTempPath)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(access(join(UPLOAD_TEMP_ROOT, String(firstPid)))).rejects.toMatchObject({ code: 'ENOENT' });
      const resumedStagingSession = await jsonRequest<UploadSession>(activeServer, token, 'GET', `/api/v1/uploads/${stagingSessionId}`);
      expect(resumedStagingSession).toMatchObject({ id: stagingSessionId, status: 'receiving', receivedBytes: 0 });
      const idempotentStagingSession = await jsonRequest<{ id: string }>(
        activeServer,
        token,
        'POST',
        '/api/v1/uploads',
        {
          filename: 'staging-retry.epub',
          sizeBytes: bigEpub.length,
          idempotencyKey: stagingIdempotencyKey,
          target: { kind: 'existing_book', bookId: bookIds[0] },
          contentType: 'application/epub+zip',
        },
        [201],
      );
      expect(idempotentStagingSession.id).toBe(stagingSessionId);
      await uploadChunk(activeServer, token, stagingSessionId, 'staging-retry.epub', bigEpub);
      const stagedRetry = await completeSession(activeServer, token, stagingSessionId);
      expect(stagedRetry).toMatchObject({ status: 'completed', bookId: bookIds[0] });
      expectedFiles.set(bookIds[0]!, bigEpub);
      const [stagingRow] = (await pool.query<{ staging_path: string }>('SELECT staging_path FROM upload_sessions WHERE id = $1', [stagingSessionId]))
        .rows;
      await assertStagingRemoved(stagingRow!.staging_path);

      const stagedEpubPath = await createEpubFixture(rootPath, 'after-staging.epub', {
        title: 'Recovery after staging',
        paddingBytes: 128,
      });
      const stagedEpub = await readFile(stagedEpubPath);
      const beforeFinalizeId = await createSession(activeServer, token, bookIds[1]!, 'after-staging.epub', stagedEpub.length);
      await uploadChunk(activeServer, token, beforeFinalizeId, 'after-staging.epub', stagedEpub);
      const [stagedRow] = (await pool.query<{ staging_path: string }>('SELECT staging_path FROM upload_sessions WHERE id = $1', [beforeFinalizeId]))
        .rows;
      await assertFileExists(stagedRow!.staging_path);
      await stopServer(activeServer);

      activeServer = await startServer(databaseUrl, appDataPath, jwtSecret);
      servers.push(activeServer);
      const receivingSession = await jsonRequest<UploadSession>(activeServer, token, 'GET', `/api/v1/uploads/${beforeFinalizeId}`);
      expect(receivingSession).toMatchObject({ status: 'receiving', receivedBytes: stagedEpub.length });
      expect(await pool.query('SELECT id FROM book_files WHERE book_id = $1', [bookIds[1]]).then((result) => result.rowCount)).toBe(0);
      const stagedCompletion = await completeSession(activeServer, token, beforeFinalizeId);
      expect(stagedCompletion).toMatchObject({ status: 'completed', bookId: bookIds[1] });
      expectedFiles.set(bookIds[1]!, stagedEpub);
      await assertStagingRemoved(stagedRow!.staging_path);

      const uncommittedEpubPath = await createEpubFixture(rootPath, 'before-commit.epub', {
        title: 'Recovery before transaction commit',
        paddingBytes: 128,
      });
      const uncommittedEpub = await readFile(uncommittedEpubPath);
      const uncommittedSessionId = await createSession(activeServer, token, bookIds[2]!, 'before-commit.epub', uncommittedEpub.length);
      await uploadChunk(activeServer, token, uncommittedSessionId, 'before-commit.epub', uncommittedEpub);
      await pool.query(`
        CREATE OR REPLACE FUNCTION bookorbit_recovery_pause_book_file() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          PERFORM pg_sleep(60);
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER bookorbit_recovery_pause_book_file
        BEFORE INSERT ON book_files
        FOR EACH ROW EXECUTE FUNCTION bookorbit_recovery_pause_book_file();
      `);
      const uncommittedCompletion = completeSession(activeServer, token, uncommittedSessionId).catch(() => null);
      await waitForDatabaseSleep(pool, activeServer.appName);
      await stopServer(activeServer);
      await uncommittedCompletion;
      await dropRecoveryTriggers(pool);

      activeServer = await startServer(databaseUrl, appDataPath, jwtSecret);
      servers.push(activeServer);
      const recoveredUncommitted = await jsonRequest<UploadSession>(activeServer, token, 'GET', `/api/v1/uploads/${uncommittedSessionId}`);
      expect(recoveredUncommitted).toMatchObject({ status: 'receiving', receivedBytes: uncommittedEpub.length });
      expect(await pool.query('SELECT id FROM book_files WHERE book_id = $1', [bookIds[2]]).then((result) => result.rowCount)).toBe(0);
      const uncommittedDestinationMatches = await Promise.all(
        (await findFiles(libraryPath)).map(async (path) => ((await readFile(path)).equals(uncommittedEpub) ? path : null)),
      );
      expect(uncommittedDestinationMatches.filter(Boolean)).toHaveLength(1);
      const retriedUncommitted = await completeSession(activeServer, token, uncommittedSessionId);
      expect(retriedUncommitted).toMatchObject({ status: 'completed', bookId: bookIds[2] });
      expectedFiles.set(bookIds[2]!, uncommittedEpub);
      const [uncommittedRow] = (
        await pool.query<{ staging_path: string }>('SELECT staging_path FROM upload_sessions WHERE id = $1', [uncommittedSessionId])
      ).rows;
      await assertStagingRemoved(uncommittedRow!.staging_path);

      const committedEpubPath = await createEpubFixture(rootPath, 'after-commit.epub', {
        title: 'Recovery after transaction commit',
        paddingBytes: 128,
      });
      const committedEpub = await readFile(committedEpubPath);
      const committedSessionId = await createSession(activeServer, token, bookIds[3]!, 'after-commit.epub', committedEpub.length);
      await uploadChunk(activeServer, token, committedSessionId, 'after-commit.epub', committedEpub);
      await pool.query(`
        CREATE OR REPLACE FUNCTION bookorbit_recovery_pause_session() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.status = 'processing' AND NEW.status = 'completed' AND NEW.target_book_id IS NOT NULL THEN
            PERFORM pg_sleep(60);
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER bookorbit_recovery_pause_session
        BEFORE UPDATE ON upload_sessions
        FOR EACH ROW EXECUTE FUNCTION bookorbit_recovery_pause_session();
      `);
      const committedCompletion = completeSession(activeServer, token, committedSessionId).catch(() => null);
      await waitForDatabaseSleep(pool, activeServer.appName);
      const [committedBeforeRestart] = (
        await pool.query<{ status: string; staging_path: string }>('SELECT status, staging_path FROM upload_sessions WHERE id = $1', [
          committedSessionId,
        ])
      ).rows;
      expect(committedBeforeRestart?.status).toBe('processing');
      expect((await pool.query('SELECT id FROM book_files WHERE book_id = $1', [bookIds[3]])).rowCount).toBe(1);
      await stopServer(activeServer);
      await committedCompletion;
      await dropRecoveryTriggers(pool);

      activeServer = await startServer(databaseUrl, appDataPath, jwtSecret);
      servers.push(activeServer);
      const recoveredCommitted = await jsonRequest<UploadSession>(activeServer, token, 'GET', `/api/v1/uploads/${committedSessionId}`);
      expect(recoveredCommitted).toMatchObject({ status: 'completed', id: committedSessionId });
      await assertStagingRemoved(committedBeforeRestart!.staging_path);
      expectedFiles.set(bookIds[3]!, committedEpub);

      for (const bookId of bookIds) {
        const files = await pool.query<{ absolute_path: string }>('SELECT absolute_path FROM book_files WHERE book_id = $1', [bookId]);
        expect(files.rowCount).toBe(1);
        await assertFileExists(files.rows[0]!.absolute_path);
        expect(await readFile(files.rows[0]!.absolute_path)).toEqual(expectedFiles.get(bookId));
      }
      const books = await pool.query<{ id: number }>('SELECT id FROM books WHERE library_id = $1 ORDER BY id', [libraryId]);
      expect(books.rows.map((row) => row.id).sort()).toEqual([...bookIds].sort());
      const duplicateHashes = await pool.query<{ file_hash: string; count: string }>(
        `SELECT file_hash, count(*)::text AS count FROM book_files
         WHERE book_id = ANY($1::int[]) GROUP BY file_hash`,
        [bookIds],
      );
      expect(duplicateHashes.rows.every((row) => row.count === '1')).toBe(true);

      const repeatedCompletion = await completeSession(activeServer, token, committedSessionId);
      expect(repeatedCompletion).toMatchObject({ status: 'completed', id: committedSessionId });
      expect((await pool.query('SELECT id FROM books WHERE library_id = $1', [libraryId])).rowCount).toBe(bookIds.length);
    } finally {
      await dropRecoveryTriggers(pool);
      if (activeServer) await stopServer(activeServer);
      for (const server of servers) {
        if (server.process.pid) {
          await rm(join(UPLOAD_TEMP_ROOT, String(server.process.pid)), { recursive: true, force: true });
        }
      }
      await pool.end();
      if (originalAppDataPath === undefined) delete process.env.APP_DATA_PATH;
      else process.env.APP_DATA_PATH = originalAppDataPath;
      if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = originalJwtSecret;
      await rm(rootPath, { recursive: true, force: true });
    }
  });
});
