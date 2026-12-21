export type {
  UserFacingError as ChatFailure,
  UserFacingErrorKind as ChatFailureKind,
} from '@/lib/userFacingError';
export {
  userFacingErrorFromCause as chatFailureFromCause,
  userFacingErrorFromFrame as chatFailureFromFrame,
} from '@/lib/userFacingError';
