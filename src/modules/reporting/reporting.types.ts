// --------------------------------------------------------------------------
// Api

export type ReportingToken = 'fps1' | 'fcs' | 'combined';

export const REPORTING_TOKENS: ReportingToken[] = ['fps1', 'fcs', 'combined'];

export type ApiFpsYearlyRow = {
	year: number;
	// raw amounts (18 decimals), as strings to preserve precision
	earnings: string;
	balance: string;
	value: string;
};
