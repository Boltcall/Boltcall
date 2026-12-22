import React from 'react';
import LegalComparisonPage from '../components/compare/LegalComparisonPage';
import lexiDesk from '../data/legalComparisons/lexiDesk';

const CompareBoltcallVsLexidesk: React.FC = () => <LegalComparisonPage data={lexiDesk} />;

export default CompareBoltcallVsLexidesk;
