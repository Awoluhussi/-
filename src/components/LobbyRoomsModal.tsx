import { useEffect, useState } from 'react';
import { X, Plus, Users, ArrowRight } from 'lucide-react';
import type { RoomStatus, WinPattern } from '../shared/bingo';

interface RoomListItem {
  roomId: string;
  roomName: string;
  status: RoomStatus;
  roundNumber: number;
  playerCount: number;
  maxPlayers: number;
  calledCount: number;
  winPattern: WinPattern;
}

interface LobbyRoomsModalProps {
  isOpen: boolean;
  currentRoomId: string;
  onSelectRoom: (roomId: string) => void;
  onClose: () => void;
}

export function LobbyRoomsModal({
  isOpen,
  currentRoomId,
  onSelectRoom,
  onClose,
}: LobbyRoomsModalProps) {
  const [rooms, setRooms] = useState<RoomListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [customRoom, setCustomRoom] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    fetch('/api/rooms')
      .then((r) => r.json())
      .then((data: { rooms?: RoomListItem[] }) => {
        setRooms(data.rooms || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const handleJoinCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customRoom.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    if (!cleaned) return;
    onSelectRoom(cleaned);
    setCustomRoom('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rooms-modal-title"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#1C1928] border border-white/10 shadow-2xl p-5 sm:p-6 max-h-[85vh] overflow-y-auto ahadu-scroll">
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4 sm:hidden" />

        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 id="rooms-modal-title" className="text-xl font-bold text-[#FBF9F5]">
              አዳራሾች / Game Rooms
            </h2>
            <p className="text-xs text-[#FBF9F5]/65 mt-1">
              እስከ 200 ተጫዋቾች በአንድ Room መጫወት ይችላሉ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rooms modal"
            className="h-11 w-11 rounded-xl bg-white/5 hover:bg-white/10 text-[#FBF9F5]/80 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Create or join custom room */}
        <form onSubmit={handleJoinCustom} className="flex items-center gap-2 mb-5">
          <input
            type="text"
            value={customRoom}
            onChange={(e) => setCustomRoom(e.target.value)}
            placeholder="አዲስ Room ኮድ (ምሳሌ: ADDIS-5)"
            maxLength={20}
            className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#13111C] border border-white/10 text-sm text-[#FBF9F5] placeholder:text-[#FBF9F5]/35 focus:outline-none focus:border-[#F2B705]"
          />
          <button
            type="submit"
            disabled={!customRoom.trim()}
            className="h-11 px-4 rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] disabled:opacity-40 text-xs font-extrabold text-[#16141F] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Join / Create
          </button>
        </form>

        {/* Active Rooms List */}
        <div className="space-y-2">
          {loading ? (
            <p className="text-sm text-[#FBF9F5]/50 py-6 text-center">Loading rooms...</p>
          ) : rooms.length === 0 ? (
            <p className="text-sm text-[#FBF9F5]/50 py-6 text-center">No active rooms yet.</p>
          ) : (
            rooms.map((room) => {
              const isCurrent = room.roomId === currentRoomId;
              return (
                <button
                  key={room.roomId}
                  type="button"
                  onClick={() => {
                    onSelectRoom(room.roomId);
                    onClose();
                  }}
                  className={`w-full min-h-[60px] px-4 py-3 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer border ${
                    isCurrent
                      ? 'bg-[#242033] border-[#F2B705]/50'
                      : 'bg-white/[0.03] border-white/5 hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#FBF9F5] truncate">
                      {room.roomName}
                      {isCurrent ? ' · Current' : ''}
                    </p>
                    <p className="text-xs text-[#FBF9F5]/60 tabular-nums mt-0.5">
                      {room.roomId} · Round {room.roundNumber} ·{' '}
                      {room.status === 'PLAYING'
                        ? `Playing (${room.calledCount}/75)`
                        : room.status === 'WINNER'
                          ? 'Round Complete'
                          : 'Waiting in Lobby'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs font-semibold text-[#FBF9F5]/85 tabular-nums">
                    <Users className="h-4 w-4 text-[#F2B705]" />
                    <span>
                      {room.playerCount}/{room.maxPlayers}
                    </span>
                    <ArrowRight className="h-4 w-4 text-[#FBF9F5]/40" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
