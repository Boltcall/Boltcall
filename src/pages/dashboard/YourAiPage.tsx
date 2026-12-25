import React from 'react';
import { Outlet } from 'react-router-dom';
import { Sparkles, User, BookOpen, Volume2, Phone, PhoneCall, Mic, TrendingUp } from 'lucide-react';
import DashboardTabBar, { type DashboardTab } from '../../components/dashboard/DashboardTabBar';
import { useIndustry } from '../../hooks/useIndustry';

// Absolute paths: the receptionist and improvements pages keep their own URLs outside /your-ai.
const tabs = (lawFirm: boolean): DashboardTab[] => [
  { to: '/dashboard/your-ai/overview', label: 'Overview', icon: <Sparkles className="w-4 h-4" /> },
  { to: '/dashboard/ai-receptionist', label: lawFirm ? 'Intake Receptionist' : 'Receptionist', icon: <Mic className="w-4 h-4" /> },
  { to: '/dashboard/your-ai/personality', label: 'Personality', icon: <User className="w-4 h-4" /> },
  { to: '/dashboard/your-ai/knowledge', label: 'Knowledge', icon: <BookOpen className="w-4 h-4" /> },
  { to: '/dashboard/your-ai/voice', label: 'Voice', icon: <Volume2 className="w-4 h-4" /> },
  { to: '/dashboard/your-ai/phone', label: 'Phone', icon: <Phone className="w-4 h-4" /> },
  { to: '/dashboard/your-ai/test', label: 'Test', icon: <PhoneCall className="w-4 h-4" /> },
  { to: '/dashboard/qa/review', label: 'Improvements', icon: <TrendingUp className="w-4 h-4" /> },
];

const YourAiPage: React.FC = () => {
  const { lawFirm } = useIndustry();
  return (
  <div className="flex flex-col h-full">
    <DashboardTabBar tabs={tabs(lawFirm)} />
    <div className="flex-1 min-h-0">
      <Outlet />
    </div>
  </div>
  );
};

export default YourAiPage;
