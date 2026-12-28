import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export const OfflineIndicator: React.FC = () => {
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-offline-indicator
      className="fixed bottom-4 left-1/2 z-[115] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-[#EAB354]/40 bg-[#18181C]/95 px-4 py-2.5 text-[12px] font-medium text-[#F2F0EB] shadow-[0_12px_32px_rgba(0,0,0,0.6)] backdrop-blur-md"
    >
      <WifiOff size={15} className="shrink-0 text-[#F5C970]" />
      <span className="truncate">Mode offline — menampilkan data yang tersimpan di perangkat</span>
    </div>
  );
};
