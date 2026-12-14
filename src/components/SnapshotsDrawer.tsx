import React, { useState } from "react";
import { Bookmark, RotateCcw, Trash2, X, Plus } from "lucide-react";
import { DraftSnapshot } from "../types";

interface SnapshotsDrawerProps {
  open: boolean;
  snapshots: DraftSnapshot[];
  onClose: () => void;
  onSaveSnapshot: (name: string) => void;
  onRestoreSnapshot: (snapshot: DraftSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
}

export const SnapshotsDrawer: React.FC<SnapshotsDrawerProps> = ({
  open,
  snapshots,
  onClose,
  onSaveSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
}) => {
  const [name, setName] = useState("");

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim() || `Draft ${snapshots.length + 1}`;
    onSaveSnapshot(trimmed);
    setName("");
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-slate-700" />
            <h3 className="font-semibold text-sm text-slate-900">Draft Snapshots</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="p-4 border-b border-slate-200 bg-slate-50 space-y-2">
          <label className="block text-xs font-medium text-slate-700">
            Save current schedule & locks as a named snapshot
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`e.g., Draft ${snapshots.length + 1} - Sent to Residents`}
              className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
        </form>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {snapshots.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-400">
              No snapshots saved yet. Save a draft before experimenting with edits or re-solves.
            </div>
          ) : (
            snapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-3 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-medium text-xs text-slate-900 truncate">{snap.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {new Date(snap.createdAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRestoreSnapshot(snap)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSnapshot(snap.id)}
                    title="Delete snapshot"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
