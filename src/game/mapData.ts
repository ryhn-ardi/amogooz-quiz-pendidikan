import {
  DoorDef,
  MapData,
  MapValidationResult,
  RoomDef,
  SolidObject,
  TaskStationDef,
  Vec2,
} from './types';

export const PLAYER_RADIUS = 18;
const ROOM_W = 760;
const ROOM_H = 600;
const WORLD_W = ROOM_W * 3; // 2280
const WORLD_H = ROOM_H * 3; // 1800
const WALL_T = 22;
const DOOR_W = 124; // > 3.4x player diameter (36px)

const ROOM_CONFIG: Omit<RoomDef, 'bounds'>[] = [
  { id: 'r_0_0', col: 0, row: 0, name: 'Kafetaria', theme: 'kafetaria', floorColor: '#3D3028', floorAccent: '#4C3D33', wallTrim: '#B45309' },
  { id: 'r_1_0', col: 1, row: 0, name: 'Perpustakaan', theme: 'perpustakaan', floorColor: '#2B3540', floorAccent: '#364351', wallTrim: '#6366F1' },
  { id: 'r_2_0', col: 2, row: 0, name: 'Laboratorium', theme: 'lab', floorColor: '#20383C', floorAccent: '#2A494E', wallTrim: '#06B6D4' },
  { id: 'r_0_1', col: 0, row: 1, name: 'Ruang Kelas', theme: 'kelas', floorColor: '#3A3A32', floorAccent: '#47473D', wallTrim: '#EAB308' },
  { id: 'r_1_1', col: 1, row: 1, name: 'Aula Utama', theme: 'aula', floorColor: '#293042', floorAccent: '#343D54', wallTrim: '#F59E0B' },
  { id: 'r_2_1', col: 2, row: 1, name: 'UKS', theme: 'uks', floorColor: '#253A37', floorAccent: '#2F4A46', wallTrim: '#10B981' },
  { id: 'r_0_2', col: 0, row: 2, name: 'Gudang', theme: 'gudang', floorColor: '#322F2C', floorAccent: '#403C38', wallTrim: '#9CA3AF' },
  { id: 'r_1_2', col: 1, row: 2, name: 'Ruang Guru', theme: 'guru', floorColor: '#382B2B', floorAccent: '#473737', wallTrim: '#EC4899' },
  { id: 'r_2_2', col: 2, row: 2, name: 'Taman Indoor', theme: 'taman', floorColor: '#233627', floorAccent: '#2D4732', wallTrim: '#84CC16' },
];

function buildWallsAndDoors(): { walls: SolidObject[]; doors: DoorDef[] } {
  const walls: SolidObject[] = [];
  const doors: DoorDef[] = [];

  const pushWall = (id: string, x: number, y: number, w: number, h: number) => {
    walls.push({
      id,
      roomId: 'wall',
      kind: 'wall',
      x,
      y,
      w,
      h,
      blocksSight: true,
      blocksBullets: true,
    });
  };

  // Outer perimeter
  pushWall('w_top', 0, 0, WORLD_W, WALL_T);
  pushWall('w_bottom', 0, WORLD_H - WALL_T, WORLD_W, WALL_T);
  pushWall('w_left', 0, 0, WALL_T, WORLD_H);
  pushWall('w_right', WORLD_W - WALL_T, 0, WALL_T, WORLD_H);

  // Vertical dividers (between cols 0|1 and 1|2) with doorway in center of each row
  for (let c = 1; c <= 2; c++) {
    const x = c * ROOM_W - WALL_T / 2;
    for (let r = 0; r < 3; r++) {
      const y0 = r * ROOM_H;
      const doorY = y0 + (ROOM_H - DOOR_W) / 2;
      pushWall(`wv_${c}_${r}_a`, x, y0, WALL_T, doorY - y0);
      pushWall(`wv_${c}_${r}_b`, x, doorY + DOOR_W, WALL_T, y0 + ROOM_H - (doorY + DOOR_W));

      const roomA = `r_${c - 1}_${r}`;
      const roomB = `r_${c}_${r}`;
      doors.push({
        id: `d_${roomA}_${roomB}`,
        roomA,
        roomB,
        orientation: 'v',
        x,
        y: doorY,
        w: WALL_T,
        h: DOOR_W,
        label: `Pintu ${c}-${r + 1}V`,
      });
    }
  }

  // Horizontal dividers (between rows 0|1 and 1|2) with doorway in center of each col
  for (let r = 1; r <= 2; r++) {
    const y = r * ROOM_H - WALL_T / 2;
    for (let c = 0; c < 3; c++) {
      const x0 = c * ROOM_W;
      const doorX = x0 + (ROOM_W - DOOR_W) / 2;
      pushWall(`wh_${c}_${r}_a`, x0, y, doorX - x0, WALL_T);
      pushWall(`wh_${c}_${r}_b`, doorX + DOOR_W, y, x0 + ROOM_W - (doorX + DOOR_W), WALL_T);

      const roomA = `r_${c}_${r - 1}`;
      const roomB = `r_${c}_${r}`;
      doors.push({
        id: `d_${roomA}_${roomB}`,
        roomA,
        roomB,
        orientation: 'h',
        x: doorX,
        y,
        w: DOOR_W,
        h: WALL_T,
        label: `Pintu ${c + 1}-${r}H`,
      });
    }
  }

  return { walls, doors };
}

function addRoomProps(rooms: RoomDef[]): { props: SolidObject[]; stations: TaskStationDef[] } {
  const props: SolidObject[] = [];
  const stations: TaskStationDef[] = [];

  const getRoom = (col: number, row: number) => rooms.find((r) => r.col === col && r.row === row)!;

  const p = (
    room: RoomDef,
    idx: string,
    kind: SolidObject['kind'],
    rx: number,
    ry: number,
    w: number,
    h: number,
    opts?: Partial<Pick<SolidObject, 'label' | 'color' | 'accent' | 'blocksSight' | 'blocksBullets'>>
  ) => {
    props.push({
      id: `${room.id}_${idx}`,
      roomId: room.id,
      kind,
      x: room.bounds.x + rx,
      y: room.bounds.y + ry,
      w,
      h,
      label: opts?.label,
      color: opts?.color,
      accent: opts?.accent,
      blocksSight: opts?.blocksSight ?? (kind !== 'pond' && kind !== 'stage' && kind !== 'bench'),
      blocksBullets: opts?.blocksBullets ?? (kind !== 'pond' && kind !== 'stage'),
    });
  };

  const s = (room: RoomDef, idx: string, kind: TaskStationDef['kind'], rx: number, ry: number, label: string) => {
    stations.push({
      id: `st_${room.id}_${idx}`,
      roomId: room.id,
      x: room.bounds.x + rx,
      y: room.bounds.y + ry,
      kind,
      label,
    });
  };

  // 1. Kafetaria (0,0)
  {
    const r = getRoom(0, 0);
    p(r, 'counter', 'counter', 70, 56, 280, 52, { label: 'Dapur & Kasir' });
    p(r, 'fridge', 'fridge', 470, 52, 76, 56, { label: 'Kulkas' });
    p(r, 't1', 'table_wood', 110, 210, 118, 66);
    p(r, 't2', 'table_wood', 110, 380, 118, 66);
    p(r, 't3', 'table_wood', 475, 380, 118, 66);
    s(r, '1', 'panel', 605, 86, 'Kasir Kantin');
    s(r, '2', 'computer', 165, 145, 'Menu Digital');
    s(r, '3', 'panel', 640, 480, 'Panel Kulkas');
  }

  // 2. Perpustakaan (1,0)
  {
    const r = getRoom(1, 0);
    p(r, 'bs1', 'bookshelf', 78, 92, 170, 46);
    p(r, 'bs2', 'bookshelf', 512, 92, 170, 46);
    p(r, 'bs3', 'bookshelf', 78, 340, 170, 46);
    p(r, 'bs4', 'bookshelf', 512, 340, 170, 46);
    p(r, 'rt', 'table_wood', 300, 180, 160, 74, { label: 'Meja Baca' });
    s(r, '1', 'books', 160, 175, 'Rak Ensiklopedia');
    s(r, '2', 'computer', 600, 175, 'Katalog Digital');
    s(r, '3', 'computer', 160, 440, 'Terminal Baca');
  }

  // 3. Laboratorium (2,0)
  {
    const r = getRoom(2, 0);
    p(r, 'lab1', 'table_lab', 96, 118, 175, 58, { label: 'Meja Lab A' });
    p(r, 'lab2', 'table_lab', 488, 118, 175, 58, { label: 'Meja Lab B' });
    p(r, 'lab3', 'table_lab', 488, 368, 175, 58, { label: 'Meja Reaksi' });
    p(r, 'cab', 'cabinet', 96, 392, 128, 56, { label: 'Lemari Bahan' });
    s(r, '1', 'microscope', 182, 212, 'Mikroskop A');
    s(r, '2', 'microscope', 575, 212, 'Uji Sampel');
    s(r, '3', 'panel', 575, 462, 'Panel Lab');
  }

  // 4. Ruang Kelas (0,1)
  {
    const r = getRoom(0, 1);
    p(r, 'board', 'board', 220, 42, 240, 32, { label: 'Papan Tulis' });
    p(r, 'td', 'teacher_desk', 80, 106, 112, 54);
    p(r, 'd1', 'desk', 120, 250, 96, 48);
    p(r, 'd2', 'desk', 475, 250, 96, 48);
    p(r, 'd3', 'desk', 120, 395, 96, 48);
    p(r, 'd4', 'desk', 475, 395, 96, 48);
    s(r, '1', 'board', 340, 110, 'Papan Tulis');
    s(r, '2', 'computer', 136, 195, 'Meja Guru');
    s(r, '3', 'books', 525, 480, 'Tugas Kelompok');
  }

  // 5. Aula Utama (1,1) — Center Spawn Room
  {
    const r = getRoom(1, 1);
    p(r, 'p1', 'pillar', 140, 130, 52, 52);
    p(r, 'p2', 'pillar', 568, 130, 52, 52);
    p(r, 'p3', 'pillar', 140, 418, 52, 52);
    p(r, 'p4', 'pillar', 568, 418, 52, 52);
    p(r, 'stage', 'stage', 290, 246, 180, 108, {
      label: 'Panggung Aula',
      blocksSight: false,
      blocksBullets: false,
    });
    s(r, '1', 'panel', 240, 100, 'Panel Audio');
    s(r, '2', 'panel', 520, 500, 'Terminal Aula');
  }

  // 6. UKS (2,1)
  {
    const r = getRoom(2, 1);
    p(r, 'bed1', 'bed', 110, 96, 116, 62, { label: 'Ranjang 1' });
    p(r, 'bed2', 'bed', 528, 96, 116, 62, { label: 'Ranjang 2' });
    p(r, 'cab', 'cabinet', 520, 410, 148, 58, { label: 'Lemari Obat' });
    p(r, 'desk', 'desk', 110, 410, 116, 56);
    s(r, '1', 'computer', 168, 372, 'Rekam Medis');
    s(r, '2', 'panel', 595, 372, 'Kotak P3K');
  }

  // 7. Gudang (0,2)
  {
    const r = getRoom(0, 2);
    p(r, 'c1', 'crate', 92, 92, 96, 96);
    p(r, 'c2', 'crate', 506, 92, 104, 88);
    p(r, 'sh', 'shelf_metal', 92, 360, 180, 52, { label: 'Rak Besi' });
    p(r, 'dr1', 'drum', 540, 365, 58, 58);
    p(r, 'dr2', 'drum', 612, 418, 58, 58);
    s(r, '1', 'panel', 235, 132, 'Saklar Utama');
    s(r, '2', 'computer', 180, 458, 'Inventaris');
  }

  // 8. Ruang Guru (1,2)
  {
    const r = getRoom(1, 2);
    p(r, 'd1', 'teacher_desk', 92, 108, 132, 58);
    p(r, 'd2', 'teacher_desk', 532, 108, 132, 58);
    p(r, 'sofa', 'sofa', 292, 396, 176, 56, { label: 'Sofa' });
    p(r, 'cab', 'cabinet', 92, 410, 120, 54, { label: 'Arsip' });
    p(r, 'cab2', 'cabinet', 548, 410, 120, 54, { label: 'Printer' });
    s(r, '1', 'computer', 158, 200, 'PC Nilai');
    s(r, '2', 'computer', 600, 200, 'PC Jadwal');
    s(r, '3', 'panel', 608, 372, 'Mesin Printer');
  }

  // 9. Taman Indoor (2,2)
  {
    const r = getRoom(2, 2);
    p(r, 'pond', 'pond', 274, 210, 212, 146, {
      label: 'Kolam',
      blocksSight: false,
      blocksBullets: false,
    });
    p(r, 'pot1', 'pot', 100, 100, 62, 62);
    p(r, 'pot2', 'pot', 598, 100, 62, 62);
    p(r, 'pot3', 'pot', 100, 438, 62, 62);
    p(r, 'pot4', 'pot', 598, 438, 62, 62);
    p(r, 'bench', 'bench', 310, 432, 140, 42, { blocksSight: false });
    s(r, '1', 'panel', 195, 132, 'Sensor Siram');
    s(r, '2', 'books', 525, 468, 'Catatan Flora');
  }

  return { props, stations };
}

function buildSpawns(aula: RoomDef): Vec2[] {
  const cx = aula.bounds.x + aula.bounds.w / 2;
  const cy = aula.bounds.y + aula.bounds.h / 2;
  return [
    { x: cx - 140, y: cy - 95 },
    { x: cx, y: cy - 115 },
    { x: cx + 140, y: cy - 95 },
    { x: cx - 175, y: cy },
    { x: cx + 175, y: cy },
    { x: cx - 140, y: cy + 95 },
    { x: cx, y: cy + 115 },
    { x: cx + 140, y: cy + 95 },
    { x: cx - 70, y: cy - 165 },
    { x: cx + 70, y: cy + 165 },
  ];
}

export function createMapData(): MapData {
  const rooms: RoomDef[] = ROOM_CONFIG.map((rc) => ({
    ...rc,
    bounds: {
      x: rc.col * ROOM_W,
      y: rc.row * ROOM_H,
      w: ROOM_W,
      h: ROOM_H,
    },
  }));

  const { walls, doors } = buildWallsAndDoors();
  const { props, stations } = addRoomProps(rooms);
  const aula = rooms.find((r) => r.theme === 'aula')!;
  const spawns = buildSpawns(aula);

  return {
    width: WORLD_W,
    height: WORLD_H,
    playerRadius: PLAYER_RADIUS,
    rooms,
    walls,
    props,
    doors,
    stations,
    spawns,
  };
}

export const GAME_MAP: MapData = createMapData();

export function getRoomAt(x: number, y: number, map: MapData = GAME_MAP): RoomDef | null {
  for (const r of map.rooms) {
    if (
      x >= r.bounds.x &&
      x <= r.bounds.x + r.bounds.w &&
      y >= r.bounds.y &&
      y <= r.bounds.y + r.bounds.h
    ) {
      return r;
    }
  }
  return null;
}

export function validateMap(map: MapData = GAME_MAP): MapValidationResult {
  const warnings: string[] = [];

  // 1. Check room reachability via doors (BFS from Aula)
  const adj = new Map<string, string[]>();
  for (const r of map.rooms) adj.set(r.id, []);
  for (const d of map.doors) {
    adj.get(d.roomA)?.push(d.roomB);
    adj.get(d.roomB)?.push(d.roomA);
  }
  const visited = new Set<string>();
  const start = map.rooms.find((r) => r.theme === 'aula')?.id || map.rooms[0]?.id;
  if (start) {
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }
  if (visited.size !== map.rooms.length) {
    warnings.push(`Ada ruangan terisolasi: ${visited.size}/${map.rooms.length} ruangan terjangkau.`);
  }

  // 2. Check spawns not inside solid objects (stage is non-blocking)
  const solids = [...map.walls, ...map.props.filter((o) => o.kind !== 'stage')];
  map.spawns.forEach((sp, i) => {
    for (const o of solids) {
      const nx = Math.max(o.x, Math.min(sp.x, o.x + o.w));
      const ny = Math.max(o.y, Math.min(sp.y, o.y + o.h));
      const dist = Math.hypot(sp.x - nx, sp.y - ny);
      if (dist < map.playerRadius) {
        warnings.push(`Titik spawn #${i + 1} terlalu dekat/di dalam objek ${o.id}.`);
      }
    }
  });

  // 3. Check stations accessible (not buried inside solid prop)
  for (const st of map.stations) {
    for (const o of solids) {
      if (st.x >= o.x && st.x <= o.x + o.w && st.y >= o.y && st.y <= o.y + o.h) {
        warnings.push(`Stasiun task ${st.id} berada di dalam objek solid ${o.id}.`);
      }
    }
  }

  // 4. Check door width >= 2x player diameter
  const minDoor = map.playerRadius * 4;
  for (const d of map.doors) {
    const opening = d.orientation === 'v' ? d.h : d.w;
    if (opening < minDoor) {
      warnings.push(`Pintu ${d.id} terlalu sempit (${opening}px < ${minDoor}px).`);
    }
  }

  return {
    valid: warnings.length === 0,
    warnings,
    reachableRooms: visited.size,
    totalRooms: map.rooms.length,
  };
}
