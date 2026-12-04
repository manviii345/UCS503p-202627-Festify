import { useState, useEffect } from 'react';
import { validateEvent } from '../lib/validateEvent';
import { motion } from 'framer-motion';

interface ZoneOption {
  id: number;
  name: string;
  category: string;
  color: string;
}

interface CreateEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  event?: any | null; // when set, the modal edits this event instead of creating one
}

const EMPTY_FORM = {
  name: '',
  description: '',
  image: '',
  category: 'Technical',
  date: '',
  startTime: '',
  endTime: '',
  venue: '',
  zoneId: '',
  maxParticipants: '',
  registrationDeadline: '',
  rules: '',
  prizes: '',
  contact: '',
  mapImage: ''
};

export default function CreateEventModal({ isOpen, onClose, onSuccess, event }: CreateEventModalProps) {
  const [formData, setFormData] = useState({ ...EMPTY_FORM });
  const [zones, setZones] = useState<ZoneOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  // Prefill the form when editing an existing event; reset it for creation.
  useEffect(() => {
    if (isOpen) {
      if (event) {
        setFormData({
          name: event.name || '',
          description: event.description || '',
          image: event.image || '',
          category: event.category || 'Technical',
          date: event.date || '',
          startTime: event.startTime || '',
          endTime: event.endTime || '',
          venue: event.venue || '',
          zoneId: event.zoneId ? String(event.zoneId) : '',
          maxParticipants: event.maxParticipants ? String(event.maxParticipants) : '',
          registrationDeadline: event.registrationDeadline || '',
          rules: event.rules || '',
          prizes: event.prizes || '',
          contact: event.contact || '',
          mapImage: event.mapImage || ''
        });
      } else {
        setFormData({ ...EMPTY_FORM });
      }
    }
  }, [isOpen, event]);

  useEffect(() => {
    if (isOpen) {
      const token = localStorage.getItem('festify_token');
      fetch('/api/fests/1/venue', {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      })
        .then(r => r.ok ? r.json() : [])
        .then(data => setZones(Array.isArray(data) ? data : []))
        .catch(err => console.error('Failed to load venue zones', err));
    }
  }, [isOpen]);

  // Reads a chosen map image file into a data URL (kept on the event, shown to students).
  const handleMapUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 2500000) {
      alert('Map image must be smaller than about 2 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setFormData(prev => ({ ...prev, mapImage: String(reader.result || '') }));
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateEvent(formData, { full: true });
    if (check.error) {
      alert(check.error);
      return;
    }
    setLoading(true);
    const token = localStorage.getItem('festify_token');

    try {
      const payload = {
        ...formData,
        zoneId: formData.zoneId ? Number(formData.zoneId) : null
      };

      const res = await fetch(event ? `/api/admin/events/${event.id}` : '/api/admin/events', {
        method: event ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        onSuccess();
        onClose();
      } else {
        const errData = await res.json();
        alert(errData.error || (event ? 'Failed to update event' : 'Failed to create event'));
      }
    } catch (error) {
      console.error(error);
      alert(event ? 'Error updating event' : 'Error creating event');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateAiDescription = async () => {
    if (!formData.name) {
      alert('Please enter an Event Name first to generate a description!');
      return;
    }
    setAiLoading(true);
    const token = localStorage.getItem('festify_token');

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          message: `Draft an exciting, professional event description for a college fest event titled "${formData.name}" in category "${formData.category}". Keep it under 3 sentences.`
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.reply) {
          setFormData(prev => ({ ...prev, description: data.reply }));
        }
      } else {
        // Fallback draft if assistant endpoint is not ready
        setFormData(prev => ({
          ...prev,
          description: `Get ready for ${formData.name}! Join top participants in this thrilling ${formData.category} competition with exciting prizes and live crowds.`
        }));
      }
    } catch (err) {
      setFormData(prev => ({
        ...prev,
        description: `Join us for ${formData.name}, an epic ${formData.category} event packed with energy, innovation, and intense competition!`
      }));
    } finally {
      setAiLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm font-fredoka overflow-y-auto pt-20 pb-20">
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.9, opacity: 0 }}
        className="bg-[#F7F2E7] border-2 border-[#1A1A1A] rounded-2xl p-6 md:p-8 max-w-2xl w-full shadow-[6px_6px_0px_#1A1A1A] relative mt-auto mb-auto"
      >
        <button 
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 rounded-full border-2 border-[#1A1A1A] flex items-center justify-center font-bold hover:bg-[#EC6484] hover:text-white transition-colors"
        >
          ✕
        </button>

        <h3 className="text-2xl font-black text-[#1A1A1A] mb-6">{event ? '✏️ Edit Event' : '+ Create New Event'}</h3>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Event Name *</label>
              <input required name="name" value={formData.name} onChange={handleChange} type="text" placeholder="e.g. Hacklipse 2026" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Category *</label>
              <select required name="category" value={formData.category} onChange={handleChange} className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]">
                <option value="Technical">Technical</option>
                <option value="Cultural">Cultural</option>
                <option value="Sports">Sports</option>
                <option value="Gaming">Gaming</option>
                <option value="Workshop">Workshop</option>
                <option value="Hackathon">Hackathon</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70">Description *</label>
              <button
                type="button"
                onClick={handleGenerateAiDescription}
                disabled={aiLoading}
                className="text-[10px] font-bold px-2 py-0.5 bg-[#4A7C59] text-white rounded-lg border border-[#1A1A1A] hover:bg-[#3B6447] transition-colors flex items-center gap-1"
              >
                ✨ {aiLoading ? 'Generating...' : 'Generate with AI'}
              </button>
            </div>
            <textarea required name="description" value={formData.description} onChange={handleChange} rows={2} className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" placeholder="Detailed description of the event..."></textarea>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Poster/Image URL</label>
            <input name="image" value={formData.image} onChange={handleChange} type="url" placeholder="https://..." className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Event Map (optional, image up to ~2 MB)</label>
            <div className="flex items-center gap-3 flex-wrap">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleMapUpload}
                className="text-xs font-semibold file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-2 file:border-[#1A1A1A] file:bg-[#F4C430] file:text-xs file:font-bold file:cursor-pointer"
                id="event-map-upload"
              />
              {formData.mapImage && (
                <button type="button" onClick={() => setFormData(prev => ({ ...prev, mapImage: '' }))} className="px-2.5 py-1 rounded-lg text-[10px] font-bold border border-[#1A1A1A] bg-red-100 hover:bg-red-200 text-red-600">
                  Remove map
                </button>
              )}
            </div>
            {formData.mapImage && (
              <img src={formData.mapImage} alt="Event map preview" className="mt-2 max-h-40 rounded-xl border-2 border-[#1A1A1A] object-contain bg-white" />
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Date *</label>
              <input required name="date" value={formData.date} onChange={handleChange} type="date" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Start Time *</label>
              <input required name="startTime" value={formData.startTime} onChange={handleChange} type="time" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">End Time *</label>
              <input required name="endTime" value={formData.endTime} onChange={handleChange} type="time" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Venue Name *</label>
              <input required name="venue" value={formData.venue} onChange={handleChange} type="text" placeholder="Main Auditorium" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Map Zone Link</label>
              <select name="zoneId" value={formData.zoneId} onChange={handleChange} className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]">
                <option value="">-- Select Campus Zone --</option>
                {zones.map(z => (
                  <option key={z.id} value={z.id}>{z.name} ({z.category})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Max Participants *</label>
              <input required name="maxParticipants" value={formData.maxParticipants} onChange={handleChange} type="number" min="1" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Reg. Deadline *</label>
              <input required name="registrationDeadline" value={formData.registrationDeadline} onChange={handleChange} type="date" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Prizes</label>
              <input name="prizes" value={formData.prizes} onChange={handleChange} type="text" placeholder="1st: $500, 2nd: $200" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Contact Info</label>
              <input name="contact" value={formData.contact} onChange={handleChange} type="text" placeholder="John: +1234567890" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1A1A1A]/70 mb-1">Rules</label>
              <input name="rules" value={formData.rules} onChange={handleChange} type="text" className="w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]" placeholder="1. Must be a student..." />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={onClose} className="px-5 py-2.5 text-xs font-bold border-2 border-[#1A1A1A] rounded-xl hover:bg-[#1A1A1A]/5 transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="px-5 py-2.5 bg-[#F4C430] text-[#1A1A1A] text-xs font-bold rounded-xl border-2 border-[#1A1A1A] shadow-[3px_3px_0px_#1A1A1A] hover:bg-[#F06E38] hover:text-white transition-colors uppercase tracking-wide">
              {loading ? 'Saving...' : (event ? 'Save Changes' : 'Publish Event')}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
