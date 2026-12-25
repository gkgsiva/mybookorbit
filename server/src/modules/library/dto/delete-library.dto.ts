import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class DeleteLibraryDto {
  /** Also delete the library's files from cloud storage. They are kept unless this is set. */
  @IsOptional()
  @Transform(({ obj }: { obj: Record<string, unknown> }) =>
    obj.deleteFiles === 'true' ? true : obj.deleteFiles === 'false' ? false : obj.deleteFiles,
  )
  @IsBoolean()
  deleteFiles?: boolean;
}
