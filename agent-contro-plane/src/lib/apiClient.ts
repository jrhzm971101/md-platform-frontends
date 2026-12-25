import { createPath } from '@md/frontend-core';
import { API_BASE, apiJson, apiResponse } from './sessionClient';

export {
  ApiError,
  buildUrl,
  readApiError,
} from '@md/frontend-core';
export { API_BASE, apiJson, apiResponse };

export function withApiBase(path: string, base: string = API_BASE): string {
  return createPath(base, path);
}
