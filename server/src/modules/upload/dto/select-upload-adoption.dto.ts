import { IsInt, Min, ValidateIf } from 'class-validator';

export class SelectUploadAdoptionDto {
  @ValidateIf((dto: SelectUploadAdoptionDto) => dto.bookId !== null)
  @IsInt()
  @Min(1)
  bookId!: number | null;
}
