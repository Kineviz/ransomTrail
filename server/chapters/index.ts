import { alert } from './alert';
import { casefile } from './casefile';
import { cashout } from './cashout';
import type { Chapter } from './chapter';
import { mixing } from './mixing';
import { owners } from './owners';
import { payers } from './payers';
import { services } from './services';
import { trail } from './trail';

/** The steps of the investigation, in the order an investigator would take them. */
export const CHAPTERS: Chapter[] = [alert, payers, cashout, trail, mixing, owners, services, casefile];

export const chapterById = (id: string) => CHAPTERS.find((c) => c.id === id);
