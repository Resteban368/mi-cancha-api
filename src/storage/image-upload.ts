import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

/** Vercel corta los cuerpos en 4,5 MB: 4 MB deja margen para el multipart. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** Archivo recibido por multer (solo lo que usamos). */
export interface UploadedImage {
  buffer: Buffer;
  size: number;
}

/** Imagen ya validada, con su tipo real. */
export interface ValidImage extends UploadedImage {
  contentType: string;
  extension: string;
}

/** Tipos aceptados, reconocidos por su firma y no por el nombre o el mimetype del cliente. */
const IMAGE_TYPES = [
  { contentType: 'image/jpeg', extension: 'jpg', magic: [0xff, 0xd8, 0xff] },
  {
    contentType: 'image/png',
    extension: 'png',
    magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
];

/**
 * Valida la imagen subida (presente, JPG o PNG, máx. 4 MB) y la reencoda con
 * sharp: aplica la rotación EXIF y luego quita TODOS los metadatos (Comment,
 * Artist, Copyright, GPS…), donde se encontraron payloads XSS almacenados sin
 * sanitizar. El resultado es un archivo nuevo, no el original con los
 * metadatos editados.
 */
export async function validateImage(
  file: UploadedImage | undefined,
): Promise<ValidImage> {
  if (!file?.size) {
    throw new BadRequestException('Adjunta la imagen en el campo "image"');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new BadRequestException('La imagen no puede superar 4 MB');
  }
  const type = IMAGE_TYPES.find(({ magic }) =>
    magic.every((byte, i) => file.buffer[i] === byte),
  );
  if (!type) throw new BadRequestException('La imagen debe ser JPG o PNG');

  let buffer: Buffer;
  try {
    // rotate() aplica la orientación EXIF a los píxeles; al no llamar
    // withMetadata(), sharp no copia ningún metadato del original (es su
    // comportamiento por defecto), así que el resultado no lleva EXIF.
    const pipeline = sharp(file.buffer).rotate();
    buffer =
      type.contentType === 'image/png'
        ? await pipeline.png().toBuffer()
        : await pipeline.jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new BadRequestException('No se pudo procesar la imagen');
  }
  return {
    buffer,
    size: buffer.length,
    contentType: type.contentType,
    extension: type.extension,
  };
}
