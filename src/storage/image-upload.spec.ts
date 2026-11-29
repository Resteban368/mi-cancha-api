import { BadRequestException } from '@nestjs/common';
import {
  EXIF_PAYLOAD,
  TEST_JPEG,
  TEST_PNG,
} from '../../test/support/image-fixtures.js';
import { MAX_IMAGE_BYTES, validateImage } from './image-upload.js';

describe('validateImage', () => {
  it('rechaza si falta el archivo o pesa 0', async () => {
    await expect(validateImage(undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      validateImage({ buffer: Buffer.alloc(0), size: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza más de 4 MB sin intentar decodificar la imagen', async () => {
    await expect(
      validateImage({ buffer: TEST_JPEG, size: MAX_IMAGE_BYTES + 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza lo que no sea JPG o PNG por su firma, aunque diga serlo', async () => {
    const fakeGif = Buffer.from('GIF89a....');
    await expect(
      validateImage({ buffer: fakeGif, size: fakeGif.length }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('acepta un JPG real y devuelve su tipo y extensión', async () => {
    const result = await validateImage({
      buffer: TEST_JPEG,
      size: TEST_JPEG.length,
    });
    expect(result.contentType).toBe('image/jpeg');
    expect(result.extension).toBe('jpg');
  });

  it('acepta un PNG real y devuelve su tipo y extensión', async () => {
    const result = await validateImage({
      buffer: TEST_PNG,
      size: TEST_PNG.length,
    });
    expect(result.contentType).toBe('image/png');
    expect(result.extension).toBe('png');
  });

  it('quita el EXIF (donde se encontraron payloads XSS almacenados sin sanitizar)', async () => {
    // TEST_JPEG trae un EXIF Copyright = EXIF_PAYLOAD; confirma que el
    // original sí lo tiene, para que la prueba no pase por accidente.
    expect(TEST_JPEG.includes(EXIF_PAYLOAD)).toBe(true);

    const result = await validateImage({
      buffer: TEST_JPEG,
      size: TEST_JPEG.length,
    });

    expect(result.buffer.includes(EXIF_PAYLOAD)).toBe(false);
    expect(result.size).toBe(result.buffer.length);
    // No es el mismo buffer: se reencoda, no se edita el original in-place.
    expect(result.buffer).not.toBe(TEST_JPEG);
  });

  it('rechaza una imagen con una firma válida pero datos corruptos', async () => {
    // Magic bytes de JPEG, pero sin el resto del archivo: sharp no la decodifica.
    const corrupt = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0]);
    await expect(
      validateImage({ buffer: corrupt, size: corrupt.length }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
