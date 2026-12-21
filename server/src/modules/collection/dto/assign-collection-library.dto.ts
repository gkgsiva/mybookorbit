import { IsBoolean, IsInt, Min } from 'class-validator';

export class AssignCollectionLibraryDto {
  @IsInt()
  @Min(1)
  libraryId: number;

  @IsBoolean()
  confirmRemoveIncompatible: boolean;
}
