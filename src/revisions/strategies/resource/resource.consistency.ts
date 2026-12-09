import { findFieldProblems } from '../../envelope/field-compare';
import { RESOURCE_FIELD_CONFIG } from './resource.config';
import type { ResourceSnapshot } from './resource.types';

const CURRENCY_CODE = /^[A-Z]{3}$/;

function currencyProblems({
  certificationCost,
  certificationCurrency,
}: ResourceSnapshot): string[] {
  if (certificationCurrency === undefined || certificationCurrency === null) {
    return certificationCost === undefined || certificationCost === null
      ? []
      : ['certificationCurrency: required when certificationCost is set'];
  }

  // A non-string is already reported by the field config check
  if (typeof certificationCurrency !== 'string') return [];

  return CURRENCY_CODE.test(certificationCurrency)
    ? []
    : ['certificationCurrency: must be a three-letter ISO 4217 code'];
}

export const findSnapshotProblems = (snapshot: ResourceSnapshot): string[] => {
  if (snapshot.deleted === true) return [];
  return [
    ...findFieldProblems(RESOURCE_FIELD_CONFIG, snapshot),
    ...currencyProblems(snapshot),
  ];
};
