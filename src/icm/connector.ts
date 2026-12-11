import { usesSimulatedTrailer } from '@/lib/devSettings';

import type { Connector } from './transport';
import { bleConnector } from './transports/ble';
import { mockConnector } from './transports/mock';

/** Real Bluetooth, or the simulated trailers when that developer setting is on. */
export function getConnector(): Connector {
  return usesSimulatedTrailer() ? mockConnector : bleConnector;
}
