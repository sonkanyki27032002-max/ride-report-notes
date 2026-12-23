import React from 'react';
import { AlertTriangle, Check, Copy, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', copied: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, errorMessage: error?.message || 'Lỗi giao diện không xác định' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[RideReportNotes ErrorBoundary]', error, info);
  }

  handleCopy = () => {
    try {
      navigator.clipboard?.writeText(this.state.errorMessage);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-app text-primary flex items-center justify-center p-6">
          <div className="max-w-md w-full rrn-card-elevated rounded-3xl p-6 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--rrn-danger-bg)] border border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-lg font-extrabold text-primary">Ứng dụng vừa gặp lỗi hiển thị</h1>
            <p className="text-sm text-secondary leading-relaxed">
              Toàn bộ dữ liệu báo cáo và ảnh hiện trường vẫn được lưu an toàn 100% trong cơ sở dữ liệu cục bộ.
            </p>
            <div className="text-xs text-muted bg-surface-subtle border border-subtle rounded-xl p-3 font-mono break-words text-left">
              {this.state.errorMessage}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={this.handleCopy}
                className="flex-1 min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                {this.state.copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {this.state.copied ? 'Đã sao chép' : 'Sao chép lỗi'}
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                Tải lại ứng dụng
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
