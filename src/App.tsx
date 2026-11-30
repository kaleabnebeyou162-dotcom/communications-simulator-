/*
 * ============================================================================
 * Introduction to Communication Systems Simulator — Bright Lab-Instrument Interface
 * ============================================================================
 */

import React, { useRef, useState } from 'react';
import { BookOpen, RotateCcw } from 'lucide-react';
import { TabId } from './dsp';
import { SimulationProvider, useSimulation } from './state/SimulationContext';
import { LandingPage } from './components/LandingPage';
import { BottomReferenceStrip, HelpDrawer } from './components/HelpPanel';
import { SimulatorTab } from './modules/SimulatorTab';
import { TransformationsTab } from './modules/TransformationsTab';
import { CoherentAmTab } from './modules/CoherentAmTab';
import { FmBesselTab } from './modules/FmBesselTab';
import { SuperhetTab } from './modules/SuperhetTab';
import { AwgnSnrTab } from './modules/AwgnSnrTab';
import { FmThresholdTab } from './modules/FmThresholdTab';
import { LinkBudgetTab } from './modules/LinkBudgetTab';
import { ReceiverChainTab } from './modules/ReceiverChainTab';
import { MediaTab } from './modules/MediaTab';

const TABS: { id: TabId; label: string }[] = [
  { id: 'simulator', label: '01. Simulator' },
  { id: 'transforms', label: '02. Transforms' },
  { id: 'coherent', label: '03. Coherent AM/SSB' },
  { id: 'fm_bessel', label: '04. FM & Bessel' },
  { id: 'superhet', label: '05. Superhet' },
  { id: 'awgn_snr', label: '06. AWGN & SNR' },
  { id: 'fm_threshold', label: '07. FM Threshold' },
  { id: 'link_budget', label: '08. Link Budget' },
  { id: 'receiver_chain', label: '09. Receiver Chain' },
  { id: 'media', label: '10. Media' },
];

const SimulatorWorkspace: React.FC<{ onScrollToHome: () => void }> = ({
  onScrollToHome,
}) => {
  const { activeTab, setActiveTab, resetAll, params } = useSimulation();
  const [helpOpen, setHelpOpen] = useState(false);

  const renderTab = () => {
    switch (activeTab) {
      case 'simulator':
        return <SimulatorTab />;
      case 'transforms':
        return <TransformationsTab />;
      case 'coherent':
        return <CoherentAmTab />;
      case 'fm_bessel':
        return <FmBesselTab />;
      case 'superhet':
        return <SuperhetTab />;
      case 'awgn_snr':
        return <AwgnSnrTab />;
      case 'fm_threshold':
        return <FmThresholdTab />;
      case 'link_budget':
        return <LinkBudgetTab />;
      case 'receiver_chain':
        return <ReceiverChainTab />;
      case 'media':
        return <MediaTab />;
    }
  };

  return (
    <section
      id="simulator-section"
      className="min-h-screen bg-[#F4F7FB] text-slate-900 flex flex-col overflow-x-hidden"
    >
      {/* Top Instrument Header */}
      <header className="border-b border-slate-200 bg-white px-4 lg:px-6 py-2.5 flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-4 min-w-0">
          <button
            type="button"
            onClick={onScrollToHome}
            title="Scroll back to Home"
            className="text-left min-w-0 cursor-pointer group"
          >
            <h1 className="text-sm sm:text-base font-bold tracking-tight text-slate-950 group-hover:text-[#0284C7] transition-colors truncate">
              Introduction to Communication Systems Simulator
            </h1>
          </button>

          <span className="hidden md:inline text-xs text-slate-500 truncate font-mono">
            fs = 200 kHz · fc = {(params.carrierFreqHz / 1000).toFixed(0)} kHz ·{' '}
            {params.modulation.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={onScrollToHome}
            className="text-xs font-medium text-slate-600 hover:text-[#0284C7] transition-colors cursor-pointer whitespace-nowrap"
          >
            About
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#0284C7] transition-colors cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#0284C7]" />
            <span>Help &amp; Theory</span>
          </button>

          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded border border-slate-300 bg-slate-50 text-slate-800 hover:border-[#0284C7] hover:text-[#0284C7] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </header>

      {/* Underline Tab Bar */}
      <nav
        aria-label="Simulator Modules"
        className="border-b border-slate-200 bg-[#F8FAFC] px-4 lg:px-6"
      >
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center gap-x-5 gap-y-0.5">
          {TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 -mb-px ${
                  active
                    ? 'border-[#0284C7] text-[#0284C7] font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-6 py-5 min-w-0">
        {renderTab()}
      </main>

      {/* Slim Bottom Reference Strip */}
      <BottomReferenceStrip />

      {/* Collapsible Slide-Out Help Drawer */}
      <HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)} />
    </section>
  );
};

export default function App() {
  const simulatorRef = useRef<HTMLDivElement | null>(null);

  const scrollToSimulator = () => {
    simulatorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scrollToHome = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <SimulationProvider>
      <div className="flex flex-col">
        <LandingPage onLaunch={scrollToSimulator} />
        <div ref={simulatorRef}>
          <SimulatorWorkspace onScrollToHome={scrollToHome} />
        </div>
      </div>
    </SimulationProvider>
  );
}
