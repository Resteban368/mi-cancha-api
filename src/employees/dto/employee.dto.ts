import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const PIN_PATTERN = /^[0-9]{4,6}$/;
const DOCUMENT_PATTERN = /^[0-9]{5,15}$/;

export class CreateEmployeeDto {
  /** @example Carlos Pérez */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  /** Cédula, sin puntos. @example 1234567890 */
  @Transform(trim)
  @IsString()
  @Matches(DOCUMENT_PATTERN, {
    message: 'La cédula debe tener solo números (5 a 15 dígitos)',
  })
  documentId: string;

  /** PIN de 4 a 6 dígitos para abrir/cerrar su caja. @example 2468 */
  @IsString()
  @Matches(PIN_PATTERN, { message: 'El PIN debe tener entre 4 y 6 dígitos' })
  pin: string;
}

export class UpdateEmployeeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  /** Para cambiarle el PIN. */
  @IsOptional()
  @IsString()
  @Matches(PIN_PATTERN, { message: 'El PIN debe tener entre 4 y 6 dígitos' })
  pin?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class EmployeeDto {
  id: string;
  name: string;
  documentId: string;
  isActive: boolean;
}
