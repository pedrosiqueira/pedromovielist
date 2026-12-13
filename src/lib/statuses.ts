export const STATUS_IDS = [1, 2, 3, 4] as const;

export type StatusId = (typeof STATUS_IDS)[number];

export interface StatusItem {
	id: number;
	name: string;
	emoji: string;
}

export const DEFAULT_STATUSES: readonly StatusItem[] = [
	{ id: 1, name: 'Para assistir', emoji: '🍿' },
	{ id: 2, name: 'Para baixar', emoji: '⬇️' },
	{ id: 3, name: 'Assistiria de novo', emoji: '🔁' },
	{ id: 4, name: 'Assistido', emoji: '✅' }
];

export function isValidStatusId(value: number): value is StatusId {
	return (STATUS_IDS as readonly number[]).includes(value);
}
