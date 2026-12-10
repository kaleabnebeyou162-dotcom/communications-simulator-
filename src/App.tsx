/*
 * ============================================================================
 * Introduction to Communication Systems Simulator — Bright Lab-Instrument Interface
 * ============================================================================
 */

import React, { useState } from 'react';
import { BookOpen, RotateCcw } from 'lucide-react';
import { TabId } from './dsp';
import { SimulationProvider, useSimulation } from './state/SimulationContext';
import { LandingPage, LANDING_CONTENT } from './components/LandingPage';
import { AauLogo } from './components/AauLogo';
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

const TABS: { id: TabId; num: string; label: string }[] = [
  { id: 'simulator', num: '01', label: 'Simulator' },
  { id: 'transforms', num: '02', label: 'Transforms' },
  { id: 'coherent', num: '03', label: 'Coherent AM/SSB' },
  { id: 'fm_bessel', num: '04', label: 'FM & Bessel' },
  { id: 'superhet', num: '05', label: 'Superhet' },
  { id: 'awgn_snr', num: '06', label: 'AWGN & SNR' },
  { id: 'fm_threshold', num: '07', label: 'FM Threshold' },
  { id: 'link_budget', num: '08', label: 'Link Budget' },
  { id: 'receiver_chain', num: '09', label: 'Receiver Chain' },
  { id: 'media', num: '10', label: 'Media' },
];

const SimulatorWorkspace: React.FC<{ onReturnHome: () => void }> = ({ onReturnHome }) => {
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
    <div className="min-h-screen bg-[#F4F7FB] text-slate-900 flex flex-col overflow-x-hidden">
      {/* Top Instrument Header with Clickable Logo Button returning Home */}
      <header className="border-b border-slate-200 bg-white px-4 lg:px-6 py-2.5 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onReturnHome}
            title="Return to Home Page"
            className="inline-flex items-center gap-2.5 px-2 py-1 -ml-2 rounded-lg border border-transparent hover:border-sky-600/30 hover:bg-sky-50/70 transition-all cursor-pointer group min-w-0"
          >
            <AauLogo
              size={36}
              logoSrc={LANDING_CONTENT.logoSrc}
              alt="Addis Ababa University Home"
              className="group-hover:scale-105 transition-transform drop-shadow-2xs"
            />
            <div className="flex flex-col text-left min-w-0">
              <span className="text-xs sm:text-sm font-bold tracking-tight text-slate-950 group-hover:text-[#0284C7] transition-colors truncate">
                {LANDING_CONTENT.projectTitle}
              </span>
              <span className="text-[10px] font-mono text-slate-500 truncate hidden sm:block">
                AAU · Click emblem to return Home
              </span>
            </div>
          </button>

          <span className="hidden xl:inline text-xs text-slate-500 truncate font-mono border-l border-slate-200 pl-3.5">
            fs = 200 kHz · fc = {(params.carrierFreqHz / 1000).toFixed(0)} kHz ·{' '}
            {params.modulation.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-3.5 shrink-0">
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

      {/* Workspace Body: Vertical Left Tab Navigation + Main Scope Area */}
      <div className="flex-1 w-full max-w-[1520px] mx-auto flex flex-col lg:flex-row min-w-0">
        {/* Left Vertical Tab Sidebar (responsive 2-col/wrap rail on mobile, fixed vertical rail on lg+) */}
        <aside
          aria-label="Simulator Modules"
          className="lg:w-52 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-[#F8FAFC] px-3 py-3 lg:py-4"
        >
          <div className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-400 px-2.5 pb-2 hidden lg:block">
            Modules (10)
          </div>
          <nav className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-1 gap-1">
            {TABS.map((tab) => {
              const active = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-2.5 py-2 text-left text-xs rounded-r transition-colors cursor-pointer border-l-2 min-w-0 ${
                    active
                      ? 'border-[#0284C7] bg-white text-[#0284C7] font-semibold shadow-2xs'
                      : 'border-transparent text-slate-600 hover:text-slate-950 hover:bg-white/60'
                  }`}
                >
                  <span
                    className={`font-mono text-[10px] shrink-0 ${
                      active ? 'text-[#0284C7]' : 'text-slate-400'
                    }`}
                  >
                    {tab.num}
                  </span>
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 px-4 lg:px-6 py-5 min-w-0">
          {renderTab()}
        </main>
      </div>

      {/* Slim Bottom Reference Strip */}
      <BottomReferenceStrip />

      {/* Collapsible Slide-Out Help Drawer */}
      <HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
};

export default function App() {
  const [showLanding, setShowLanding] = useState<boolean>(true);

  const openSimulator = () => {
    setShowLanding(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const returnHome = () => {
    setShowLanding(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <SimulationProvider>
      {showLanding ? (
        <LandingPage onLaunch={openSimulator} />
      ) : (
        <SimulatorWorkspace onReturnHome={returnHome} />
      )}
    </SimulationProvider>
  );
}
