import React, { useState } from 'react';
import { MessagesSquare, CalendarCheck, Activity } from 'lucide-react';

import ChatHistoryPage from './ChatHistoryPage';
import SmsBookingPage from './SmsBookingPage';
import MessageActivityPage from './MessageActivityPage';

type Tab = 'activity' | 'chat-history' | 'sms-booking';

const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'activity', label: 'Message Activity', icon: <Activity className="w-4 h-4" /> },
  { id: 'chat-history', label: 'Chat History', icon: <MessagesSquare className="w-4 h-4" /> },
  { id: 'sms-booking', label: 'SMS Booking', icon: <CalendarCheck className="w-4 h-4" /> },
];

const MessagesPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('activity');

  return (
    <div className="flex flex-col h-full">
      {/* Views: pills, so they read as subordinate to the hub tabs above */}
      <div className="flex gap-1 overflow-x-auto px-6 pt-4">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                : 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-[#17171b]'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto">
        {activeTab === 'activity' && <MessageActivityPage />}
        {activeTab === 'chat-history' && <ChatHistoryPage />}
        {activeTab === 'sms-booking' && <SmsBookingPage />}
      </div>
    </div>
  );
};

export default MessagesPage;
