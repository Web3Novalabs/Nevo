import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { FilterPoolsDto } from './filter-pools.dto';

describe('FilterPoolsDto category validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const validate = (category: string) =>
    pipe.transform(
      { category },
      { type: 'query', metatype: FilterPoolsDto },
    );

  it('trims the category and accepts 100 characters', async () => {
    const category = 'c'.repeat(100);
    await expect(validate('  ' + category + '  ')).resolves.toMatchObject({
      category,
    });
  });

  it('rejects a category of 101 characters', async () => {
    await expect(validate('c'.repeat(101))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
