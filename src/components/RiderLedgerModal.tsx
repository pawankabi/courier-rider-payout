import React from 'react';
import { RiderLedgerStatement, RiderLedgerStatementProps } from './RiderLedgerStatement';

export interface RiderLedgerModalProps extends RiderLedgerStatementProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export const RiderLedgerModal: React.FC<RiderLedgerModalProps> = ({
  isOpen = true,
  onClose,
  onBackToApp,
  ...props
}) => {
  if (!isOpen) return null;

  const handleClose = onClose || onBackToApp;

  return (
    <div
      className="safe-fullscreen-root fixed inset-0 z-[60] overflow-y-auto bg-slate-950 animate-in fade-in print:static print:overflow-visible print:bg-white print:p-0 print:m-0 print:h-auto print:w-auto"
      style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))' }}
    >
      <RiderLedgerStatement
        {...props}
        onBackToApp={handleClose}
      />
    </div>
  );
};

export default RiderLedgerModal;
