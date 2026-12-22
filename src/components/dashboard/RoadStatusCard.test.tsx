import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoadStatus } from '../../types/road.js';
import { formatDateTime } from '../../lib/format.js';
import { RoadStatusCard } from './RoadStatusCard.js';

const NOW = new Date('2026-08-03T10:00:00Z');
const status = (fetchedAt: string): RoadStatus => ({
  route: 'RP 222',
  destination: 'Las Leñas',
  status: 'open',
  statement: null,
  chainsRequired: false,
  machineryWorking: null,
  hazards: [],
  reportedAt: null,
  fetchedAt,
  sourceName: 'Gobierno de Mendoza',
  sourceUrl: 'https://prensa.mendoza.gob.ar/estado-de-las-rutas-en-mendoza-2/',
});
const show = (fetchedAt: string) =>
  render(<RoadStatusCard data={status(fetchedAt)} isPending={false} error={null} />);

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('RoadStatusCard', () => {
  test('dice de cuándo es el dato', () => {
    const fetchedAt = '2026-08-03T09:30:00Z';
    show(fetchedAt);
    expect(screen.getByText(`Consultado: ${formatDateTime(fetchedAt)}`)).toBeInTheDocument();
    expect(screen.queryByText(/puede haber cambiado/)).not.toBeInTheDocument();
  });

  test('avisa cuando el estado es viejo, para que nadie salga confiado', () => {
    show('2026-08-01T10:00:00Z');
    expect(screen.getByText(/puede haber cambiado/)).toBeInTheDocument();
  });
});
