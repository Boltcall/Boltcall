import React from 'react';
import LegalComparisonPage from '../components/compare/LegalComparisonPage';
import caseGen from '../data/legalComparisons/caseGen';

const CompareBoltcallVsCaseGen: React.FC = () => <LegalComparisonPage data={caseGen} />;

export default CompareBoltcallVsCaseGen;
