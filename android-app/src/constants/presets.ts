import type { InspectionArea, InspectionFinding, InspectionReport, UserProfile } from '../types/models';
import { drawRoundRect } from '../utils/fileUtils';

export const DEFAULT_PROFILE: UserProfile = {
  name: 'Trịnh Văn Sơn',
  role: 'SHE Officer',
  unit: 'SHE',
  badgeNumber: 'SW-SHE-068',
  email: 'sontv05@sungroup.com.vn',
};

export const ROLE_PRESETS = [
  'Ride Inspector',
  'Safety Inspector',
  'SHE Officer',
  'Maintenance Lead',
  'Supervisor',
];

export const UNIT_PRESETS = ['BNC', 'SBD', 'FSS', 'Castle', 'Sun World Da Nang', 'VinWonders'];

export const PROFILE_UNIT_PRESETS = ['SHE', 'BNC', 'SBD', 'FSS', 'Castle', 'VinWonders'];

export const QUICK_AREA_SUGGESTIONS = [
  'Tháp rơi (Drop Tower)',
  'Vòng quay ngựa gỗ (Carousel)',
  'Đu quay (Airborne Shot)',
  'Tàu lượn siêu tốc (Coaster)',
  'Vòng quay trẻ em (Kiddie Wheel)',
  'Xe điện đụng (Bumper Cars)',
  'Máng trượt (Alpine Coaster)',
];

export const SUN_WORLD_RIDES = [
  'Fly Swinger / Swing du Fantasie',
  'Horse Carousel',
  'Airship Theatre (Airship 1 & 2)',
  'Hops TEACUPS',
  'Moon Junction Theatre',
  'Alpine Coaster 1',
  'Alpine Coaster 2',
  'Alpine Coaster 3',
  "Let's Fly",
  'The Great Race',
  'Ferris Wheel',
  '4D Thrill Adventure',
  '5D Interactive Theatre',
  'Adventure Zone',
  'Adventure to the Center of the Earth',
  "Drop 'n Twist Tower",
  '360° Cinemas',
  'Bumper Cars (outdoor)',
  'Bumper Kart',
  'Dino Island',
  'Happy Choo Choo',
  'Kids World',
];

export const EQUIPMENT_PRESETS = [
  'Cơ cấu khóa ghế / Seat locking mechanism',
  'Cổng ra / Exit gate',
  'Đai ốc khóa – long đen / Lock nuts & washers',
  'Hệ thống điều khiển – thử quá tốc / Control system',
  'Hàng rào / Fence',
  'Quạt khu xếp hàng / Queue-line fan',
  'Vỏ ghế composite / Seat GRP shell',
  'Hộp đấu nối dưới ghế / Junction boxes',
  'Bulông bắt ghế / Seat fixing bolts',
  'Dây đai an toàn / Safety belts',
  'Ốp che trục đứng ngựa / Rod covers',
  'Bàn đạp chân thú / Animal footrests',
  'Mối nối bản mã bắt bulông / Bolted plate joint',
  'Tủ điện / Electrical cabinet',
  'Thang tiếp cận bảo trì / Access ladder',
  'Xi lanh thủy lực / Hydraulic cylinders',
  'Nút dừng khẩn cấp / Emergency stop button',
  'Khóa dây an toàn / Seatbelt buckle',
  'Ghi chú kiểm định / Inspection note',
];

export const TEAM_PRESETS = [
  'Tổ Cơ khí trò chơi / Ride Mechanical team',
  'Tổ Điện trò chơi / Ride Electrical team',
  'Tổ Xây dựng – Hạ tầng / Civil & Facilities',
  'Bộ phận Vận hành / Ride Operations',
  'An toàn (SHE) / Safety (SHE)',
  'Kỹ thuật – Hồ sơ / Engineering & Technical documents',
];

export const ANNOTATION_COLORS = ['#ef4444', '#f59e0b', '#eab308', '#22c55e', '#3b82f6', '#ffffff'];

export const ANNOTATION_QUICK_TEXTS = ['Rò rỉ dầu', 'Lỏng ốc', 'Nứt hàn', 'Mòn cáp', 'Kẹt chốt'];

function renderSampleImage(title: string, badge: string, color: string, label: string): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const grad = ctx.createLinearGradient(0, 0, 640, 480);
  grad.addColorStop(0, '#1e293b');
  grad.addColorStop(0.5, '#0f172a');
  grad.addColorStop(1, '#020617');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 480);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  for (let x = 40; x < 640; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 480);
    ctx.stroke();
  }
  for (let y = 40; y < 480; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(640, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#475569';
  ctx.beginPath();
  drawRoundRect(ctx, 140, 100, 360, 280, 16);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#64748b';
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(320, 240, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.fillRect(0, 0, 640, 56);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText(`SUN WORLD INSPECTION: ${title.toUpperCase()}`, 16, 35);
  ctx.fillStyle = color;
  ctx.beginPath();
  drawRoundRect(ctx, 470, 12, 150, 32, 8);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(badge, 545, 33);
  ctx.textAlign = 'left';
  if (label) {
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(320, 240, 32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    drawRoundRect(ctx, 140, 130, 220, 44, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(label, 150, 158);
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.fillRect(0, 436, 640, 44);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px monospace';
  ctx.fillText('Thanh tra: Trịnh Văn Sơn (SHE) | Ba Na Hills Sector 2 | Sun World', 20, 463);
  return canvas.toDataURL('image/jpeg', 0.88);
}

export function buildSunGroupSampleSeed(): {
  report: InspectionReport;
  areas: InspectionArea[];
  findings: Array<Omit<InspectionFinding, 'photos'> & { samplePhotoDataUrl?: string; sampleCaption?: string; sampleTime?: string }>;
} {
  const now = Date.now();
  const day = 86400000;
  const reportId = 'rep-bnc-sep-2026';
  const report: InspectionReport = {
    id: reportId,
    title: 'Report Rides BNC September 2026',
    unit: 'SHE',
    date: '2026-09-14',
    inspectorName: 'Trịnh Văn Sơn',
    status: 'In Progress',
    createdAt: now - day * 3,
    updatedAt: now,
  };

  const areas: InspectionArea[] = SUN_WORLD_RIDES.map((name, idx) => ({
    id: `area-sample-${String(idx + 1).padStart(2, '0')}`,
    reportId,
    name,
    date: '2026-09-14',
    createdAt: now - day * 3 + idx * 60000,
    updatedAt: now,
  }));

  const inspector = 'TÜV NORD Nederland\nJ. Vermander B.Eng.\n(Giám sát: Trịnh Văn Sơn - SHE)';

  const rawFindings: Array<{
    id: string;
    areaIdx: number;
    equipment: string;
    desc: string;
    priority: 'TYPE 1' | 'TYPE 2' | 'TYPE 3' | 'THEO DÕI';
    rec: string;
    date: string;
    status: 'Open' | 'Closed';
    img?: [string, string, string, string];
    caption?: string;
    time?: string;
  }> = [
    {
      id: 'F-SAMPLE-001',
      areaIdx: 0,
      equipment: 'Cơ cấu khóa ghế / Seat locking mechanism',
      desc: '[Mục / Item — – 063528ZW_PER_20260914]\nVít lỏng/thiếu ở cơ cấu khóa ghế số 15, 23, 45 và 50. Đã khắc phục trong lúc kiểm định.',
      priority: 'TYPE 2',
      rec: 'Đã xử lý tại chỗ. Bổ sung hạng mục kiểm tra vít cơ cấu khóa ghế vào checklist hằng ngày.\nPhụ trách đề xuất: Tổ Cơ khí trò chơi',
      date: '2026-09-14',
      status: 'Closed',
      img: ['Fly Swinger Seat Lock', 'TYPE 2 REQUIRED', '#f59e0b', 'VÍT LỎNG KHÓA GHẾ'],
      caption: 'Vít khóa ghế số 15, 23, 45 và 50',
      time: '08:31',
    },
    {
      id: 'F-SAMPLE-002',
      areaIdx: 0,
      equipment: 'Cổng ra / Exit gate',
      desc: '[Mục / Item 1 – 063528ZW_PER_20260914]\nLực đóng cổng ra quá lớn, nguy cơ kẹp/đè.',
      priority: 'TYPE 2',
      rec: 'Điều chỉnh lực đóng cổng hoặc lắp bộ giảm chấn; đo kiểm lực đóng sau điều chỉnh.\nPhụ trách: Tổ Cơ khí trò chơi',
      date: '2026-09-14',
      status: 'Open',
      img: ['Fly Swinger Exit Gate', 'TYPE 2 REQUIRED', '#f59e0b', 'LỰC ĐÓNG CỔNG QUÁ LỚN'],
      caption: 'Cổng ra lực đóng quá lớn',
      time: '08:45',
    },
    {
      id: 'F-SAMPLE-003',
      areaIdx: 0,
      equipment: 'Đai ốc khóa – long đen / Lock nuts & washers',
      desc: 'Thiếu long đen khóa tại tất cả các mối nối sử dụng loại đai ốc khóa này.',
      priority: 'TYPE 3',
      rec: 'Rà soát toàn bộ mối nối dùng loại đai ốc này, lắp bổ sung long đen khóa theo bản vẽ NSX.',
      date: '2026-09-14',
      status: 'Open',
    },
    {
      id: 'F-SAMPLE-004',
      areaIdx: 0,
      equipment: 'Ghi chú kiểm định / Inspection note',
      desc: 'Ghế 5/6, 23/24 ngừng sử dụng khi kiểm định.',
      priority: 'THEO DÕI',
      rec: 'Sửa chữa, báo TÜV trước khi đưa vào sử dụng.',
      date: '2026-09-14',
      status: 'Open',
    },
    {
      id: 'F-SAMPLE-005',
      areaIdx: 1,
      equipment: 'Dây đai an toàn / Safety belts',
      desc: 'Một số dây đai không điều chỉnh được, không đảm bảo an toàn cho trẻ nhỏ.',
      priority: 'TYPE 1',
      rec: 'Thay toàn bộ dây đai không điều chỉnh được bằng dây đai điều chỉnh được theo tiêu chuẩn NSX.',
      date: '2026-09-14',
      status: 'Open',
      img: ['Carousel Safety Belts', 'TYPE 1 CRITICAL', '#dc2626', 'DÂY ĐAI KHÔNG CHỈNH ĐƯỢC'],
      caption: 'Dây đai an toàn không rút ngắn được',
      time: '09:15',
    },
    {
      id: 'F-SAMPLE-006',
      areaIdx: 15,
      equipment: 'Bộ căng đỉnh tháp – bulông / Tower-top tensioner – bolts',
      desc: 'Bộ căng tại đỉnh tháp mới thay, bulông cấp bền 4.6. Kiểm tra bản vẽ cơ khí và cung cấp chứng nhận của NSX.',
      priority: 'TYPE 1',
      rec: 'Đối chiếu bản vẽ S.B.F.; thay bulông đúng cấp bền (8.8/10.9) và lấy xác nhận của NSX.',
      date: '2026-09-12',
      status: 'Open',
      img: ['Drop Tower Tensioner', 'TYPE 1 CRITICAL', '#dc2626', 'BULÔNG CẤP 4.6 SAI CHUẨN'],
      caption: 'Bulông bộ căng đỉnh tháp cấp bền 4.6',
      time: '14:20',
    },
    {
      id: 'F-SAMPLE-007',
      areaIdx: 10,
      equipment: 'Hệ thống điện – trung tính/tiếp địa / Electrical – neutral/earth',
      desc: 'Điện áp giữa dây trung tính và tiếp địa > 160 V AC; giá trị yêu cầu là 0 V.',
      priority: 'TYPE 1',
      rec: 'Dừng khai thác; kiểm tra đấu nối N–PE, hệ thống tiếp địa, sửa chữa và đo kiểm lại.',
      date: '2026-09-13',
      status: 'Open',
      img: ['Ferris Wheel Earth Bonding', 'TYPE 1 CRITICAL', '#dc2626', 'ĐIỆN ÁP N-PE > 160V'],
      caption: 'Đo kiểm điện áp tiếp địa N-PE > 160V',
      time: '15:10',
    },
  ];

  const findings = rawFindings.map((f, idx) => {
    const area = areas[f.areaIdx];
    const dataUrl = f.img ? renderSampleImage(...f.img) : undefined;
    return {
      id: f.id,
      reportId,
      areaId: area.id,
      areaName: area.name,
      area: area.name,
      equipment: f.equipment,
      findingDescription: f.desc,
      priority: f.priority,
      recommendation: f.rec,
      inspectedBy: inspector,
      date: f.date,
      createdDate: f.date,
      status: f.status,
      createdTime: now - (rawFindings.length - idx) * 3600000,
      updatedAt: now,
      samplePhotoDataUrl: dataUrl,
      sampleCaption: f.caption,
      sampleTime: f.time,
    };
  });

  return { report, areas, findings };
}
