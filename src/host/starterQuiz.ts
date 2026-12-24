import { QuizAnswerKey, QuizQuestionPublic, SubjectSlot } from '../game/types';

export interface StarterQuizPack {
  subjects: Record<string, SubjectSlot>;
  questions: Record<string, Record<string, QuizQuestionPublic>>;
  answerKeys: Record<string, Record<string, QuizAnswerKey>>;
}

export function buildStarterQuizPack(): StarterQuizPack {
  const subjects: Record<string, SubjectSlot> = {
    slot1: { slotId: 'slot1', name: 'Latihan Campuran', subject: 'Umum SMP/SMA' },
    slot2: { slotId: 'slot2', name: 'Matematika Dasar', subject: 'Matematika' },
    slot3: { slotId: 'slot3', name: 'IPA Terpadu', subject: 'IPA' },
  };

  const slot1Raw = [
    { id: 'q1_1', subject: 'IPA', prompt: 'Planet terdekat dari Matahari adalah?', options: ['Venus', 'Merkurius', 'Mars', 'Bumi'], correctIndex: 1 },
    { id: 'q1_2', subject: 'Matematika', prompt: 'Hasil dari 12 × 8 − 16 adalah?', options: ['76', '80', '84', '96'], correctIndex: 1 },
    { id: 'q1_3', subject: 'IPS', prompt: 'Ibu kota negara Indonesia saat ini adalah?', options: ['Bandung', 'Surabaya', 'Jakarta', 'Medan'], correctIndex: 2 },
    { id: 'q1_4', subject: 'Bahasa Indonesia', prompt: 'Sinonim dari kata "gigih" adalah?', options: ['Malas', 'Tekun', 'Lemah', 'Ragu'], correctIndex: 1 },
    { id: 'q1_5', subject: 'IPA', prompt: 'Gas terbanyak di atmosfer Bumi adalah?', options: ['Oksigen', 'Karbon dioksida', 'Nitrogen', 'Argon'], correctIndex: 2 },
    { id: 'q1_6', subject: 'Matematika', prompt: 'Jika 3x = 27, maka nilai x adalah?', options: ['6', '7', '8', '9'], correctIndex: 3 },
    { id: 'q1_7', subject: 'IPS', prompt: 'Proklamasi Kemerdekaan Indonesia dibacakan pada tanggal?', options: ['17 Agustus 1945', '28 Oktober 1928', '1 Juni 1945', '10 November 1945'], correctIndex: 0 },
    { id: 'q1_8', subject: 'IPA', prompt: 'Organ yang memompa darah ke seluruh tubuh adalah?', options: ['Paru-paru', 'Hati', 'Jantung', 'Ginjal'], correctIndex: 2 },
    { id: 'q1_9', subject: 'Bahasa Indonesia', prompt: 'Kalimat utama dalam paragraf deduktif terletak di?', options: ['Akhir paragraf', 'Awal paragraf', 'Tengah paragraf', 'Tersebar'], correctIndex: 1 },
    { id: 'q1_10', subject: 'Matematika', prompt: 'Luas persegi dengan sisi 9 cm adalah?', options: ['36 cm²', '72 cm²', '81 cm²', '90 cm²'], correctIndex: 2 },
    { id: 'q1_11', subject: 'IPA', prompt: 'Proses perubahan wujud padat menjadi gas disebut?', options: ['Mencair', 'Membeku', 'Menyublim', 'Mengembun'], correctIndex: 2 },
    { id: 'q1_12', subject: 'IPS', prompt: 'Alat untuk mengukur arah mata angin adalah?', options: ['Barometer', 'Kompas', 'Termometer', 'Altimeter'], correctIndex: 1 },
  ];

  const slot2Raw = [
    { id: 'q2_1', subject: 'Matematika', prompt: 'Akar kuadrat dari 144 adalah?', options: ['10', '11', '12', '14'], correctIndex: 2 },
    { id: 'q2_2', subject: 'Matematika', prompt: 'Sudut siku-siku besarnya?', options: ['45°', '60°', '90°', '180°'], correctIndex: 2 },
    { id: 'q2_3', subject: 'Matematika', prompt: '25% dari 200 adalah?', options: ['25', '40', '50', '75'], correctIndex: 2 },
    { id: 'q2_4', subject: 'Matematika', prompt: 'Bilangan prima terkecil adalah?', options: ['0', '1', '2', '3'], correctIndex: 2 },
  ];

  const slot3Raw = [
    { id: 'q3_1', subject: 'IPA', prompt: 'Bagian tumbuhan yang menyerap air dan mineral adalah?', options: ['Daun', 'Akar', 'Batang', 'Bunga'], correctIndex: 1 },
    { id: 'q3_2', subject: 'IPA', prompt: 'Satuan SI untuk gaya adalah?', options: ['Joule', 'Watt', 'Newton', 'Pascal'], correctIndex: 2 },
    { id: 'q3_3', subject: 'IPA', prompt: 'Simbol kimia untuk unsur Emas adalah?', options: ['Ag', 'Au', 'Fe', 'Cu'], correctIndex: 1 },
    { id: 'q3_4', subject: 'IPA', prompt: 'Proses pembuatan makanan oleh tumbuhan hijau disebut?', options: ['Respirasi', 'Fotosintesis', 'Transpirasi', 'Fermentasi'], correctIndex: 1 },
  ];

  const packSlot = (slotId: string, list: typeof slot1Raw) => {
    const qs: Record<string, QuizQuestionPublic> = {};
    const ks: Record<string, QuizAnswerKey> = {};
    for (const item of list) {
      qs[item.id] = { id: item.id, slotId, subject: item.subject, prompt: item.prompt, options: item.options };
      ks[item.id] = { questionId: item.id, slotId, correctIndex: item.correctIndex };
    }
    return { qs, ks };
  };

  const s1 = packSlot('slot1', slot1Raw);
  const s2 = packSlot('slot2', slot2Raw);
  const s3 = packSlot('slot3', slot3Raw);

  return {
    subjects,
    questions: { slot1: s1.qs, slot2: s2.qs, slot3: s3.qs },
    answerKeys: { slot1: s1.ks, slot2: s2.ks, slot3: s3.ks },
  };
}
