import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CheckInDto } from './check-in.dto';
import { CheckOutDto } from './check-out.dto';

describe('CheckInDto', () => {
  it('accepts a valid ISO date', async () => {
    const dto = plainToInstance(CheckInDto, { date: '2024-02-29' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects a malformed date', async () => {
    const dto = plainToInstance(CheckInDto, { date: '2024-2-2' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects an impossible calendar date', async () => {
    const dto = plainToInstance(CheckInDto, { date: '2023-02-29' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts a browser GPS accuracy radius greater than 100 meters', async () => {
    const dto = plainToInstance(CheckInDto, { latitude: 12.97, longitude: 77.59, accuracy: 250 });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects negative GPS accuracy', async () => {
    const dto = plainToInstance(CheckInDto, { accuracy: -1 });
    expect((await validate(dto)).some((error) => error.property === 'accuracy')).toBe(true);
  });

  it('accepts browser-reported GPS accuracy above 100 meters for check-out too', async () => {
    const dto = plainToInstance(CheckOutDto, { latitude: 12.97, longitude: 77.59, accuracy: 250 });
    expect(await validate(dto)).toHaveLength(0);
  });
});
