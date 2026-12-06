import { Wrench } from 'lucide-react';

export default function PhasePlaceholderPage({ title, phase, description }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center max-w-xl mx-auto mt-6 space-y-3">
      <div className="w-12 h-12 mx-auto rounded-xl bg-amber-50 text-[#E58A24] flex items-center justify-center">
        <Wrench className="w-6 h-6" />
      </div>
      <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-700">
        Scheduled for Phase {phase}
      </span>
      <h2 className="text-xl font-bold text-[#17191C]">{title}</h2>
      <p className="text-sm text-gray-600">{description}</p>
    </div>
  );
}
