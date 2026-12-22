import React from 'react';
import LegalComparisonPage from '../components/compare/LegalComparisonPage';
import legalClerk from '../data/legalComparisons/legalClerk';

const CompareBoltcallVsLegalClerk: React.FC = () => <LegalComparisonPage data={legalClerk} />;

export default CompareBoltcallVsLegalClerk;
