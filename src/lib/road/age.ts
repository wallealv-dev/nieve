import type { RoadStatus } from '../../types/road.js';

/** The server refreshes the report every 30 to 60 minutes: past this, what is on screen is a saved copy. */
const OLD_AFTER_MS = 2 * 60 * 60 * 1000;

export function isOldRoadStatus(status: RoadStatus, now = new Date()): boolean {
  return now.getTime() - new Date(status.fetchedAt).getTime() > OLD_AFTER_MS;
}
