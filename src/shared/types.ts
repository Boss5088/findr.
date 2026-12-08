export const ITEM_CATEGORIES = [
  'Electronics',
  'Bags and backpacks',
  'ID cards and wallets',
  'Clothing',
  'Accessories',
  'Books and stationery',
  'Keys',
  'Other',
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const CAMPUS_OPTIONS = [
  'Northgate University — Main Campus',
  'Westfield Institute of Technology',
  'Oakridge State College',
  'Harborview Medical Campus',
  'Central Civic Innovation Hub',
] as const;

export const CAMPUS_LOCATIONS = [
  'Main Library — 2nd Floor Reading Room',
  'Main Library — Ground Floor Lobby',
  'Student Union Atrium',
  'Science & Engineering Hall',
  'North Quad Courtyard',
  'Commons Coffee House',
  'Recreation & Wellness Centre',
  'Lecture Hall B (South Wing)',
  'West Campus Shuttle Stop',
  'Campus Security & Lost Property Desk',
] as const;

export type ReportType = 'lost' | 'found';
export type ReportStatus = 'open' | 'matched' | 'in_verification' | 'recovered' | 'closed' | 'flagged';
export type ContactPreference = 'in_app' | 'security_desk' | 'consent_email';
export type ConfidenceLabel = 'Strong Match' | 'Possible Match' | 'Low Confidence';
export type MatchStatus =
  | 'pending'
  | 'claimed'
  | 'verifying'
  | 'verified'
  | 'manual_review'
  | 'rejected'
  | 'recovered';

export type VerificationStatus =
  | 'awaiting_finder'
  | 'ready'
  | 'passed_ai'
  | 'manual_review'
  | 'failed'
  | 'approved'
  | 'rejected';

export type VerificationVerdict = 'sufficient' | 'needs_manual_review' | 'insufficient';

export const RECOVERY_STEPS = [
  { key: 'match_detected', label: 'Potential match detected', shortLabel: 'Matched' },
  { key: 'claim_submitted', label: 'Claim submitted', shortLabel: 'Claimed' },
  { key: 'ownership_verification', label: 'Ownership verification', shortLabel: 'Verify' },
  { key: 'verification_review', label: 'Verification review', shortLabel: 'Review' },
  { key: 'recovery_coordination', label: 'Recovery coordination', shortLabel: 'Coordinate' },
  { key: 'item_handed_over', label: 'Item handed over', shortLabel: 'Handover' },
  { key: 'recovery_completed', label: 'Recovery completed', shortLabel: 'Recovered' },
] as const;

export type RecoveryStep = (typeof RECOVERY_STEPS)[number]['key'];
export type HandoverMethod = 'security_desk' | 'campus_hub' | 'public_meetup';

export type NotificationType =
  | 'match_detected'
  | 'verification_requested'
  | 'verification_passed'
  | 'recovery_updated'
  | 'item_recovered'
  | 'admin_notice';

export type AdminActionType =
  | 'approve_verification'
  | 'reject_verification'
  | 'flag_report'
  | 'unflag_report'
  | 'remove_report'
  | 'approve_match'
  | 'reject_match'
  | 'update_role'
  | 'resolve_case';

export interface MatchingWeights {
  visual: number;
  description: number;
  location: number;
  time: number;
  attributes: number;
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  visual: 35,
  description: 25,
  location: 15,
  time: 10,
  attributes: 15,
};

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const FIELD_LIMITS = {
  displayNameMax: 100,
  campusMax: 120,
  titleMin: 2,
  titleMax: 120,
  descriptionMin: 5,
  descriptionMax: 1500,
  locationMin: 2,
  locationMax: 140,
  privateFeaturesMax: 1500,
  privateFeaturesSealedMax: 8000,
  privateContactMax: 200,
  currentStorageMax: 160,
  flagReasonMax: 400,
  maxImages: 4,
  maxVerificationAttempts: 3,
  messageMax: 1000,
  reviewerNotesMax: 800,
  idPattern: /^[a-zA-Z0-9_-]{1,128}$/,
  datePattern: /^\d{4}-\d{2}-\d{2}$/,
} as const;

export interface AiAttributes {
  objectType?: string;
  brand?: string;
  primaryColor?: string;
  secondaryColor?: string;
  material?: string;
  shape?: string;
  summary?: string;
  tags?: string[];
  confidence?: number;
}

export interface ImageAnalysisResult {
  objectType: string;
  brand: string;
  primaryColor: string;
  secondaryColor: string;
  material: string;
  shape: string;
  suggestedCategory: ItemCategory;
  suggestedTitle: string;
  suggestedPublicDescription: string;
  suggestedPrivatePrompt: string;
  tags: string[];
  confidence: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  campus: string;
  photoURL?: string;
  role: 'user' | 'admin';
  onboardingComplete: boolean;
  contactPhone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ItemReport {
  id: string;
  type: ReportType;
  visibility: 'public' | 'restricted';
  ownerId: string;
  ownerName: string;
  campus: string;
  title: string;
  category: ItemCategory;
  publicDescription: string;
  imageUrls: string[];
  location: string;
  eventDate: string;
  eventTime?: string;
  approxValue?: number | null;
  currentStorage?: string;
  contactPreference: ContactPreference;
  aiAttributes?: AiAttributes;
  hasPrivateDetails: boolean;
  status: ReportStatus;
  flagged: boolean;
  flagReason?: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReportPrivateDetails {
  ownerId: string;
  reportId: string;
  privateFeatures: string;
  privateContact?: string;
  sealedChallenge?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ScoreBreakdown {
  visual: number;
  description: number;
  location: number;
  time: number;
  attributes: number;
}

export interface PotentialMatch {
  id: string;
  lostReportId: string;
  foundReportId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  participantIds: [string, string];
  lostTitle?: string;
  foundTitle?: string;
  lostImageUrl?: string;
  foundImageUrl?: string;
  overallScore: number;
  confidenceLabel: ConfidenceLabel;
  scoreBreakdown: ScoreBreakdown;
  weightsUsed: MatchingWeights;
  matchingAttributes: string[];
  explanation: string;
  locationComparison: string;
  timeComparison: string;
  status: MatchStatus;
  createdBy: string;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  focusArea: string;
}

export interface VerificationAnswer {
  questionId: string;
  answer: string;
}

export interface QuestionFeedback {
  questionId: string;
  status: 'matched' | 'partial' | 'unmatched';
  note: string;
}

export interface VerificationEvaluation {
  overallScore: number;
  verdict: VerificationVerdict;
  recommendedAction: string;
  summary: string;
  perQuestionFeedback: QuestionFeedback[];
}

export interface VerificationSession {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantId: string;
  finderId: string;
  participantIds: [string, string];
  itemTitle: string;
  questions: VerificationQuestion[];
  sealedRubric: string;
  attemptsUsed: number;
  maxAttempts: number;
  latestAnswers?: VerificationAnswer[];
  latestEvaluation?: VerificationEvaluation | null;
  status: VerificationStatus;
  reviewerNotes?: string;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VerificationAttempt {
  id: string;
  sessionId: string;
  claimantId: string;
  attemptNumber: number;
  answers: VerificationAnswer[];
  overallScore: number;
  verdict: VerificationVerdict;
  summary: string;
  createdAt?: unknown;
}

export interface RecoveryCase {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantId: string;
  finderId: string;
  participantIds: [string, string];
  itemTitle: string;
  currentStep: RecoveryStep;
  handoverMethod: HandoverMethod;
  handoverLocation?: string;
  handoverTime?: string;
  claimantContactConsent: boolean;
  finderContactConsent: boolean;
  sharedClaimantContact?: string;
  sharedFinderContact?: string;
  claimantConfirmedHandover: boolean;
  finderConfirmedHandover: boolean;
  nextActionAdvice?: string;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecoveryMessage {
  id: string;
  caseId: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt?: unknown;
}

export interface AppNotification {
  id: string;
  recipientId: string;
  senderId: string;
  type: NotificationType;
  title: string;
  body: string;
  linkView?: string;
  entityId?: string;
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminAction {
  id: string;
  adminId: string;
  adminEmail: string;
  actionType: AdminActionType;
  targetType: 'report' | 'match' | 'verification' | 'recovery_case' | 'user';
  targetId: string;
  notes: string;
  createdAt?: unknown;
}

export type AppView =
  | 'landing'
  | 'auth'
  | 'onboarding'
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'explore'
  | 'item-detail'
  | 'matches'
  | 'verification'
  | 'recovery'
  | 'notifications'
  | 'profile'
  | 'admin';
