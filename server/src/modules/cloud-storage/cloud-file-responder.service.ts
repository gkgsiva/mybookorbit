import { Injectable } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import type { FileResponseTarget } from '../../common/cloud-hooks';
import { fileValidators, planFileResponse, type FileConditionalHeaders } from '../../common/utils/file-range.utils';
import { BookFileSyncService } from './book-file-sync.service';
import { statOrNull } from './fs-walk';
import { LocalCacheService } from './local-cache.service';

function headerValue(reply: FastifyReply, name: string): string | undefined {
  const value = reply.getHeader(name);
  if (value === undefined || value === null) return undefined;
  return Array.isArray(value) ? value.join(', ') : String(value);
}

/**
 * Answers book file responses from object storage when this dyno has no local copy. Downloads
 * (Content-Disposition: attachment) are redirected to a short-lived pre-signed URL; reader and
 * audio streams keep their URL and auth and get the requested byte range proxied from storage.
 */
@Injectable()
export class CloudFileResponder {
  constructor(
    private readonly bookFiles: BookFileSyncService,
    private readonly cache: LocalCacheService,
  ) {}

  async respond(reply: FastifyReply, file: FileResponseTarget, headers: FileConditionalHeaders): Promise<boolean> {
    const object = await this.bookFiles.findObject(file.id);
    if (!object) return false;

    const local = await statOrNull(file.path);
    if (local && local.size === object.sizeBytes) {
      this.cache.touch(file.path);
      return false;
    }

    const size = object.sizeBytes;
    const validators = fileValidators({ id: file.id, size, mtimeMs: object.sourceMtimeMs });
    const plan = planFileResponse(size, validators, headers);
    const disposition = headerValue(reply, 'content-disposition');

    if (plan.kind === 'full' && disposition?.toLowerCase().startsWith('attachment')) {
      const url = await this.bookFiles.presignDownload(object, disposition, headerValue(reply, 'content-type'));
      if (url) {
        reply.header('Cache-Control', 'no-store');
        reply.redirect(url, 302);
        return true;
      }
    }

    reply.header('Accept-Ranges', 'bytes');
    reply.header('ETag', validators.etag);
    reply.header('Last-Modified', validators.lastModified);
    reply.header('Cache-Control', 'private, no-cache');
    switch (plan.kind) {
      case 'not-modified':
        reply.status(304).send();
        return true;
      case 'unsatisfiable':
        reply.status(416).header('Content-Range', `bytes */${size}`).send();
        return true;
      case 'partial':
        reply.status(206);
        reply.header('Content-Range', `bytes ${plan.start}-${plan.end}/${size}`);
        reply.header('Content-Length', plan.end - plan.start + 1);
        reply.send(await this.bookFiles.openStream(object, { start: plan.start, end: plan.end }));
        return true;
      case 'full':
        reply.header('Content-Length', size);
        reply.send(await this.bookFiles.openStream(object));
        return true;
    }
  }
}
