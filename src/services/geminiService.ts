import { GoogleGenAI } from "@google/genai";

export const analyzeVitalSigns = async (bpm: number, systolic: number, diastolic: number) => {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `Analise estes sinais vitais (simulados) de um paciente e forneça um breve comentário "robótico" e profissional:
    BPM: ${bpm}
    Pressão Arterial: ${systolic}/${diastolic} mmHg.
    
    Responda em Português de Portugal. Seja conciso. Inclua um aviso de que isto é uma simulação e não substitui um médico.`,
    config: {
      temperature: 0.7,
    }
  });
  return response.text;
};
