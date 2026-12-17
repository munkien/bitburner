export {
  CAMPAIGN_SEQUENCE,
  VALID_BITNODES,
  BITNODE_NAMES,
  bitNodeProfile,
  bitNodeProfileMultipliers,
  BN12_LEVELS,
} from "./profiles.ts";
export {
  canReadBitNodeMultipliers,
  matchBitNodeProfile,
  selectBitNodeStrategy,
  type SelectStrategyInput,
} from "./strategy.ts";
export {
  campaignNodeKey,
  ensureCampaignNode,
  nextCampaignBitnode,
  completeCampaignBitnode,
  campaignProgress,
  isCampaignComplete,
  currentCampaignNode,
  type CampaignProgress,
} from "./ledger.ts";
export type {
  BitNodeMultiplierValues,
  BitNodeProfile,
  BitNodeStrategy,
  BitNodeObservation,
  CampaignFocus,
  CampaignModule,
} from "./types.ts";
