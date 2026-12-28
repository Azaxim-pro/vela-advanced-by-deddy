import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi gangguan rendering tak terduga.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.scopeLabel || 'app'}]`, error, info);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="w-full h-full min-h-[240px] flex items-center justify-center bg-[#0B0B0D] text-[#F2F0EB] p-6">
        <div className="max-w-md w-full rounded-xl bg-[#121215] border border-white/[0.10] p-6 text-center space-y-4 shadow-2xl">
          <div className="mx-auto w-10 h-10 rounded-lg bg-[#D99B38]/12 border border-[#D99B38]/34 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-[#EAB354]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold tracking-tight text-[#F2F0EB]">
              {this.props.scopeLabel === 'chart'
                ? 'Tampilan Chart Perlu Dipulihkan'
                : 'Tampilan Terminal Perlu Dipulihkan'}
            </h2>
            <p className="text-xs text-[#A8A29E] break-words leading-relaxed">
              {this.state.errorMessage}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#EAB354] hover:bg-[#F5C970] text-[#0B0B0D] text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Pulihkan Sekarang</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 rounded-lg bg-[#18181C] hover:bg-[#202026] border border-white/[0.10] text-xs font-medium text-[#F2F0EB] transition-colors whitespace-nowrap"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      </div>
    );
  }
}
