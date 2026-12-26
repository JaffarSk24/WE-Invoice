// The items of a receipt that belong to a car: by whole words of the name, never by a part of one. Invented names.
import { describe, it, expect } from 'vitest';
import { carItem } from './item-car.js';

describe('carItem', () => {
  it.each(['NATURAL 95', 'Natural 95 E10', 'NAFTA MOTOROVA', 'Motorová nafta', 'DIESEL', 'LPG', 'CNG', 'BENZIN 95', 'Verva Diesel', 'NABIJANIE EV', 'SP95', 'EUROSUPER 95', 'TEMPO D', 'NABIJANIE 34,2 KWH', 'Elektrina nabíjanie', 'NABIJANIE'])('knows %s as fuel', (name) => {
    expect(carItem(name)).toBe('FUEL');
  });

  it.each(['AUTOUMYVAREN', 'PARKOVNE', 'Parkovanie 2 hod', 'DIALNICNA ZNAMKA', 'MYTO', 'ADBLUE 10L', 'OSTREKOVAC ZIMNY 5L', 'PREZUTIE PNEUMATIK', 'EMISNA KONTROLA', 'TK OSOBNE VOZIDLO', 'TECHNICKA KONTROLA M1', 'UMYTIE STANDARD', 'Umývanie Štandard', 'PROGRAM UMYVANIA 3'])('knows %s as a cost of a car', (name) => {
    expect(carItem(name)).toBe('CAR');
  });

  it.each(['JOGURT NATURAL 95 G', 'KANISTER NA BENZIN 10L', 'PALIVOVY FILTER', 'TECHNICKY BENZIN', 'LEPIACA PASKA', 'KLUCENKA', 'BAGETA', 'SAMSUNG EVO 970', 'SKRUTKY 10 STK', 'MOTOROVY OLEJ 5W30', 'MONTAZNE NARADIE', ''])('leaves %s alone', (name) => {
    expect(carItem(name)).toBeNull();
  });

  // Half of the VAT of a thing for the work would be lost without a word.
  it.each(['ELEKTROCENTRALA DIESEL 5 KW', 'PALIVO DO KRBU', 'PAPIER PREMIUM 100', 'OIL DIESEL 10W40', 'HODINKY DIESEL', 'NABIJANIE MOBILU', 'NABIJANIE BATERIE 10 KWH', 'PNEU SPONA', 'ZNACKA PARKOVISKO', 'ZIMNA ZMES OSIVO', 'PREZUTIE TOPANOK', 'EVO PLUS SMARTPHONE', 'VRECKOVKY TEMPO PLUS'])('takes no car from %s', (name) => {
    expect(carItem(name)).toBeNull();
  });

  it.each(['ELEKTROMOBIL ALFA', 'Osobné vozidlo 2.0 TDI diesel', 'OJAZDENE VOZIDLO NAFTA'])('takes no fuel from a car bought: %s', (name) => {
    expect(carItem(name)).toBeNull();
  });
});
