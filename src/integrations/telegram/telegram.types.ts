export type AlertType = 'governance' | 'allPositions' | 'owner';

export type PositionPriceAlertState = { alertTimestamp: number; warningTimestamp: number; lowestTimestamp: number; lowestPrice: number };
