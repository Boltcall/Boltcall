import React from 'react';
import { Outlet } from 'react-router-dom';
import { MessageSquare, Mail, Globe } from 'lucide-react';
import DashboardTabBar, { type DashboardTab } from '../../components/dashboard/DashboardTabBar';

const TABS: DashboardTab[] = [
  { to: '/dashboard/sms', label: 'SMS', icon: <MessageSquare className="w-4 h-4" /> },
  { to: '/dashboard/email', label: 'Email', icon: <Mail className="w-4 h-4" /> },
  { to: '/dashboard/chat-widget', label: 'Website Chat', icon: <Globe className="w-4 h-4" /> },
];

const ChannelsPage: React.FC = () => (
  <div className="flex flex-col h-full">
    <DashboardTabBar tabs={TABS} />
    <div className="flex-1 min-h-0 pt-4">
      <Outlet />
    </div>
  </div>
);

export default ChannelsPage;
