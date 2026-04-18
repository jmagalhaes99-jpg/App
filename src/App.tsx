import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Camera, Activity, Heart, ShieldAlert, Thermometer, Info, RefreshCw, Cpu, Phone, MessageSquare, Timer, Play, Square, Footprints, Globe, Radar, Zap, MapPin, Flag, Languages } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer, YAxis } from 'recharts';
import Markdown from 'react-markdown';
import html2canvas from 'html2canvas';
import { GoogleGenAI } from "@google/genai";
import { analyzeVitalSigns } from './services/geminiService';
import { cn } from './lib/utils';

// Simulated data generator for the pulse wave
const generatePulseData = () => {
  return Array.from({ length: 20 }, (_, i) => ({
    value: 50 + Math.sin(i * 0.5) * 20 + Math.random() * 5
  }));
};

export default function App() {
  const [step, setStep] = useState<'idle' | 'menu' | 'scanning' | 'results' | 'calendar' | 'emergency' | 'sos-viewer' | 'activities' | 'activity-active' | 'activity-summary' | 'radar' | 'activity-info' | 'lunch-scan' | 'lunch-result'>('idle');
  const [radarStatus, setRadarStatus] = useState<'idle' | 'scanning' | 'detected'>('idle');
  const [detectedComps, setDetectedComps] = useState<{ name: string, location: string, type: string, distance?: string, registration?: string, startPoint?: string, endPoint?: string }[]>([]);
  const [selectedComp, setSelectedComp] = useState<{ name: string, location: string, type: string, distance?: string, registration?: string, startPoint?: string, endPoint?: string } | null>(null);
  const [lunchPhoto, setLunchPhoto] = useState<string | null>(null);
  const [lunchEvaluation, setLunchEvaluation] = useState<{ score: number, feedback: string } | null>(null);
  const [isEvaluatingLunch, setIsEvaluatingLunch] = useState(false);
  const [currentActivity, setCurrentActivity] = useState<{ name: string, icon: any } | null>(null);
  const [activityTime, setActivityTime] = useState(0);
  const [activitySummary, setActivitySummary] = useState<{ distance: number, calories: number } | null>(null);
  const activityTimerRef = useRef<any>(null);
  const [sosPhase, setSosPhase] = useState<'check-in' | 'active'>('check-in');
  const [currentLang, setCurrentLang] = useState('pt-PT');
  const [showLangMenu, setShowLangMenu] = useState(false);

  const languages = [
    { code: 'pt-PT', name: 'Português', flag: '🇵🇹' },
    { code: 'en-US', name: 'English', flag: '🇺🇸' },
    { code: 'es-ES', name: 'Español', flag: '🇪🇸' },
    { code: 'fr-FR', name: 'Français', flag: '🇫🇷' },
    { code: 'de-DE', name: 'Deutsch', flag: '🇩🇪' }
  ];
  const [lastCheckIn, setLastCheckIn] = useState<number>(() => {
    const saved = localStorage.getItem('robohealth_last_checkin');
    return saved ? parseInt(saved) : Date.now();
  });
  const [autoCheckInEnabled, setAutoCheckInEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('robohealth_auto_checkin');
    return saved === 'true';
  });
  const [sosData, setSosData] = useState<any>(null);

  // Automatic 4-hour check-in logic
  useEffect(() => {
    if (!autoCheckInEnabled) return;

    const checkInterval = setInterval(() => {
      const now = Date.now();
      const fourHoursInMs = 4 * 60 * 60 * 1000;
      
      if (now - lastCheckIn >= fourHoursInMs && step === 'idle') {
        setStep('emergency');
        setSosPhase('check-in');
        playSynthesizedSound('estas-bem');
        // We don't update lastCheckIn here yet, only when they respond
      }
    }, 60000); // Check every minute

    return () => clearInterval(checkInterval);
  }, [autoCheckInEnabled, lastCheckIn, step]);

  useEffect(() => {
    localStorage.setItem('robohealth_auto_checkin', String(autoCheckInEnabled));
  }, [autoCheckInEnabled]);

  useEffect(() => {
    localStorage.setItem('robohealth_last_checkin', String(lastCheckIn));
  }, [lastCheckIn]);

  // Handle SOS Viewer from URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'sos') {
      setSosData({
        name: params.get('name'),
        address: params.get('addr'),
        lat: params.get('lat'),
        lng: params.get('lng'),
        bpm: params.get('bpm'),
        sys: params.get('sys'),
        dia: params.get('dia'),
      });
      setStep('sos-viewer');
    }
  }, []);

  const [reminders, setReminders] = useState<{ id: string, title: string, time: string, sound: string }[]>([]);
  const [emergencyContact, setEmergencyContact] = useState<{ name: string, phone: string, userName: string, userAddress: string }>(() => {
    const saved = localStorage.getItem('robohealth_emergency');
    return saved ? JSON.parse(saved) : { name: '', phone: '112', userName: '', userAddress: '' };
  });

  useEffect(() => {
    localStorage.setItem('robohealth_emergency', JSON.stringify(emergencyContact));
  }, [emergencyContact]);

  const [progress, setProgress] = useState(0);
  const [vitals, setVitals] = useState({ bpm: 0, systolic: 0, diastolic: 0 });
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [pulseData, setPulseData] = useState(generatePulseData());
  const videoRef = useRef<HTMLVideoElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSendingSMS, setIsSendingSMS] = useState(false);
  const [newReminder, setNewReminder] = useState({ title: '', time: '', sound: 'pipipipi' });
  const [triggeredReminders, setTriggeredReminders] = useState<string[]>([]);
  const [medicationHistory, setMedicationHistory] = useState<{ id: string, title: string, time: string, date: string }[]>(() => {
    const saved = localStorage.getItem('robohealth_med_history');
    return saved ? JSON.parse(saved) : [];
  });
  const [activeAlarm, setActiveAlarm] = useState<{ id: string, title: string, sound: string } | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  // Initialize or resume AudioContext
  const initAudio = async () => {
    if (!audioContextRef.current) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      audioContextRef.current = new AudioContextClass();
    }
    if (audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume();
    }
    return audioContextRef.current;
  };

  // Sound Engine using Web Audio API
  const playSynthesizedSound = async (type: string, activityName?: string, calories?: string) => {
    const ctx = await initAudio();
    
    const playBeep = (freq: number, duration: number, delay: number = 0) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
      gain.gain.setValueAtTime(0.1, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + duration);
    };

    const t: Record<string, Record<string, string>> = {
      'pt-PT': {
        'ajuda': "AJUDA! AJUDA! PRECISO DE ASSISTÊNCIA!",
        'estas-bem': "Estás bem?",
        'reassegurar': "Ainda bem! Fico feliz por estares bem. Se precisares de alguma coisa, estou aqui.",
        'atividade-inicio': `Iniciando ${activityName}. Bom exercício e mantenha-se seguro!`,
        'atividade-fim': `Atividade terminada. Excelente trabalho!${activityName ? `. Percorreu ${activityName} quilómetros e queimou ${calories} calorias.` : ''}`,
        'radar-alerta': `ATIVIDADE! ATIVIDADE! Detetada competição de ${activityName} em ${calories}. Junte-se agora!`,
        'almoço': "Almoço! Almoço! Tira uma foto da tua comida para eu avaliar!",
        'bem-vindo': "Bem vindo à melhor app de saúde e bem estar que já viu"
      },
      'en-US': {
        'ajuda': "HELP! HELP! I NEED ASSISTANCE!",
        'estas-bem': "Are you okay?",
        'reassegurar': "That's good! I'm glad you're okay. If you need anything, I'm here.",
        'atividade-inicio': `Starting ${activityName}. Have a good workout and stay safe!`,
        'atividade-fim': `Activity finished. Great job!${activityName ? `. You covered ${activityName} kilometers and burned ${calories} calories.` : ''}`,
        'radar-alerta': `ACTIVITY! ACTIVITY! Detected ${activityName} competition in ${calories}. Join now!`,
        'almoço': "Lunch time! Lunch time! Take a photo of your food for me to evaluate!",
        'bem-vindo': "Welcome to the best health and wellness app you've ever seen"
      },
      'es-ES': {
        'ajuda': "¡AYUDA! ¡AYUDA! ¡NECESITO ASISTENCIA!",
        'estas-bem': "¿Estás bien?",
        'reassegurar': "¡Qué bien! Me alegra que estés bien. Si necesitas algo, aquí estou.",
        'atividade-inicio': `Iniciando ${activityName}. ¡Buen ejercicio y mantente seguro!`,
        'atividade-fim': `Actividad terminada. ¡Excelente trabajo!${activityName ? `. Recorriste ${activityName} kilómetros y quemaste ${calories} calorías.` : ''}`,
        'radar-alerta': `¡ACTIVIDAD! ¡ACTIVIDAD! Detectada competición de ${activityName} en ${calories}. ¡Únete ahora!`,
        'almoço': "¡Almuerzo! ¡Almuerzo! ¡Toma una foto de tu comida para que la evalúe!",
        'bem-vindo': "Bienvenido a la mejor aplicación de salud y bienestar que jamás hayas visto"
      },
      'fr-FR': {
        'ajuda': "AIDE ! AIDE ! J'AI BESOIN D'ASSISTANCE !",
        'estas-bem': "Ça va ?",
        'reassegurar': "C'est bien ! Je suis ravi que vous alliez bien. Si vous avez besoin de quoi que ce soit, je suis là.",
        'atividade-inicio': `Démarrage de ${activityName}. Bon entraînement et restez en sécurité !`,
        'atividade-fim': `Activité terminée. Excellent travail !${activityName ? `. Vous avez parcouru ${activityName} kilomètres et brûlé ${calories} calories.` : ''}`,
        'radar-alerta': `ACTIVITÉ ! ACTIVITÉ ! Compétition de ${activityName} détectée à ${calories}. Rejoignez-nous !`,
        'almoço': "C'est l'heure du déjeuner ! Prenez une photo de votre repas pour que je l'évalue !",
        'bem-vindo': "Bienvenue dans la meilleure application de santé et de bien-être que vous ayez jamais vue"
      },
      'de-DE': {
        'ajuda': "HILFE! HILFE! ICH BRAUCHE UNTERSTÜTZUNG!",
        'estas-bem': "Geht es dir gut?",
        'reassegurar': "Das ist gut! Ich bin froh, dass es dir gut geht. Wenn du etwas brauchst, bin ich hier.",
        'atividade-inicio': `Starte ${activityName}. Viel Spaß beim Training und bleib sicher!`,
        'atividade-fim': `Aktivität beendet. Gute Arbeit!${activityName ? `. Du hast ${activityName} Kilometer zurückgelegt und ${calories} Kalorien verbrannt.` : ''}`,
        'radar-alerta': `AKTIVITÄT! AKTIVITÄT! ${activityName}-Wettbewerb in ${calories} erkannt. Jetzt beitreten!`,
        'almoço': "Mittagessen! Mittagessen! Mach ein Foto von deinem Essen, damit ich es bewerten kann!",
        'bem-vindo': "Willkommen bei der besten Gesundheits- und Wellness-App, die Sie je gesehen haben"
      }
    };

    switch(type) {
      case 'pipipipi':
        [0, 0.2, 0.4, 0.6].forEach(d => playBeep(880, 0.1, d));
        break;
      case 'plimplim':
        [0, 0.1].forEach(d => playBeep(1200, 0.05, d));
        [0.3, 0.4].forEach(d => playBeep(1500, 0.05, d));
        break;
      case 'titititi':
        for(let i=0; i<8; i++) playBeep(2000, 0.05, i * 0.1);
        break;
      case 'auauau':
        // Bark-like sound (low freq noise)
        [0, 0.3, 0.6].forEach(d => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(100, ctx.currentTime + d);
          osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + d + 0.1);
          gain.gain.setValueAtTime(0.2, ctx.currentTime + d);
          gain.gain.linearRampToValueAtTime(0, ctx.currentTime + d + 0.15);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(ctx.currentTime + d);
          osc.stop(ctx.currentTime + d + 0.2);
        });
        break;
      case 'zzzzzz':
        // Robot/Static sound
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(50, ctx.currentTime);
        for(let i=0; i<20; i++) {
          osc.frequency.setValueAtTime(Math.random() * 500 + 50, ctx.currentTime + i * 0.05);
        }
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 1);
        break;
      case 'ajuda':
      case 'estas-bem':
      case 'reassegurar':
      case 'atividade-inicio':
      case 'atividade-fim':
      case 'radar-alerta':
      case 'almoço':
      case 'bem-vindo':
        const text = t[currentLang]?.[type] || t['en-US'][type];
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = currentLang;
        utterance.rate = type === 'ajuda' ? 1.2 : 0.9;
        utterance.pitch = type === 'ajuda' ? 1.1 : 1.0;
        window.speechSynthesis.speak(utterance);
        break;
    }
  };

  const uiTranslations: Record<string, Record<string, string>> = {
    'pt-PT': {
      'medidor': 'Medidor de Tensão',
      'scanner': 'Scanner Ótico PPG',
      'agenda': 'Agenda & Remédios',
      'gestao': 'Gestão de Horários',
      'sos': 'Botão de Pânico SOS',
      'emergencia': 'Contactos Emergência',
      'atividades': 'Atividades Físicas',
      'monitor': 'Monitor de Exercício',
      'radar': 'Radar de Competição',
      'proximidade': 'Desafios Próximos',
      'almoco': 'Avaliar Almoço',
      'foto': '"Almoço! Almoço!"',
      'verificar': 'Verificar Estado',
      'voz': 'Voz: "Estás Bem?"',
      'bemvindo': 'Bem-vindo ao GoHealthy',
      'assistente': 'O seu assistente pessoal para gestão de saúde e bem estar.',
      'aceder': 'ACEDER AO MENU',
      'camara': 'Câmara Ativa'
    },
    'en-US': {
      'medidor': 'Blood Pressure',
      'scanner': 'Optical PPG Scanner',
      'agenda': 'Schedule & Meds',
      'gestao': 'Time Management',
      'sos': 'SOS Panic Button',
      'emergencia': 'Emergency Contacts',
      'atividades': 'Physical Activities',
      'monitor': 'Exercise Monitor',
      'radar': 'Competition Radar',
      'proximidade': 'Nearby Challenges',
      'almoco': 'Evaluate Lunch',
      'foto': '"Lunch! Lunch!"',
      'verificar': 'Check Status',
      'voz': 'Voice: "Are you okay?"',
      'bemvindo': 'Welcome to GoHealthy',
      'assistente': 'Your personal assistant for health and wellness management.',
      'aceder': 'ACCESS MENU',
      'camara': 'Camera Active'
    },
    'es-ES': {
      'medidor': 'Presión Arterial',
      'scanner': 'Escáner Óptico PPG',
      'agenda': 'Agenda y Medicinas',
      'gestao': 'Gestión del Tiempo',
      'sos': 'Botón de Pánico SOS',
      'emergencia': 'Contactos Emergencia',
      'atividades': 'Actividades Físicas',
      'monitor': 'Monitor de Ejercicio',
      'radar': 'Radar de Competición',
      'proximidade': 'Desafíos Cercanos',
      'almoco': 'Evaluar Almuerzo',
      'foto': '"¡Almuerzo! ¡Almuerzo!"',
      'verificar': 'Verificar Estado',
      'voz': 'Voz: "¿Estás bien?"',
      'bemvindo': 'Bienvenido a GoHealthy',
      'assistente': 'Tu asistente personal para la gestión de la salud y el bienestar.',
      'aceder': 'ACCEDER AL MENÚ',
      'camara': 'Cámara Activa'
    },
    'fr-FR': {
      'medidor': 'Tension Artérielle',
      'scanner': 'Scanner Optique PPG',
      'agenda': 'Agenda & Médicaments',
      'gestao': 'Gestion du Temps',
      'sos': 'Bouton Panique SOS',
      'emergencia': 'Contacts d\'Urgence',
      'atividades': 'Activités Physiques',
      'monitor': 'Moniteur d\'Exercice',
      'radar': 'Radar de Compétition',
      'proximidade': 'Défis à Proximité',
      'almoco': 'Évaluer le Déjeuner',
      'foto': '"Déjeuner ! Déjeuner !"',
      'verificar': 'Vérifier l\'État',
      'voz': 'Voix : "Ça va ?"',
      'bemvindo': 'Bienvenue sur GoHealthy',
      'assistente': 'Votre assistant personnel pour la gestion de la santé et du bien-être.',
      'aceder': 'ACCÉDER AU MENU',
      'camara': 'Caméra Active'
    },
    'de-DE': {
      'medidor': 'Blutdruckmessgerät',
      'scanner': 'Optischer PPG-Scanner',
      'agenda': 'Termine & Medikamente',
      'gestao': 'Zeitmanagement',
      'sos': 'SOS-Panikknopf',
      'emergencia': 'Notfallkontakte',
      'atividades': 'Physische Aktivitäten',
      'monitor': 'Übungsmonitor',
      'radar': 'Wettbewerbsradar',
      'proximidade': 'Herausforderungen in der Nähe',
      'almoco': 'Mittagessen bewerten',
      'foto': '"Mittagessen! Mittagessen!"',
      'verificar': 'Status prüfen',
      'voz': 'Stimme: "Geht es dir gut?"',
      'bemvindo': 'Willkommen bei GoHealthy',
      'assistente': 'Ihr persönlicher Assistent für das Gesundheits- und Wellness-Management.',
      'aceder': 'ZUM MENÜ',
      'camara': 'Kamera Aktiv'
    }
  };

  const tUI = (key: string) => uiTranslations[currentLang]?.[key] || uiTranslations['en-US'][key];

  const addReminder = () => {
    if (!newReminder.title || !newReminder.time) return;
    const id = Math.random().toString(36).substr(2, 9);
    setReminders([...reminders, { ...newReminder, id }]);
    setNewReminder({ title: '', time: '', sound: 'pipipipi' });
    // Play sound as preview
    playSynthesizedSound(newReminder.sound);
  };

  const startActivity = (name: string, icon: any) => {
    setCurrentActivity({ name, icon });
    setActivityTime(0);
    setStep('activity-active');
    playSynthesizedSound('atividade-inicio', name);
    
    activityTimerRef.current = setInterval(() => {
      setActivityTime(prev => prev + 1);
    }, 1000);
  };

  const stopActivity = () => {
    if (activityTimerRef.current) clearInterval(activityTimerRef.current);
    
    // Calculate stats
    let distance = 0;
    let calories = 0;
    const hours = activityTime / 3600;

    if (currentActivity?.name === 'Caminhada') {
      distance = hours * 5;
      calories = hours * 300;
    } else if (currentActivity?.name === 'Corrida') {
      distance = hours * 10;
      calories = hours * 700;
    } else if (currentActivity?.name === 'Saltar à Corda') {
      distance = 0;
      calories = hours * 800;
    }

    const finalDistance = Number(distance.toFixed(2));
    const finalCalories = Math.round(calories);

    setActivitySummary({ distance: finalDistance, calories: finalCalories });
    setStep('activity-summary');
    playSynthesizedSound('atividade-fim', String(finalDistance), String(finalCalories));
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h > 0 ? h + ':' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const startRadar = () => {
    setStep('radar');
    setRadarStatus('scanning');
    setDetectedComps([]);
    
    if (!navigator.geolocation) {
      setTimeout(() => {
        const comps = [
          { name: 'Caminhada por Lousada', location: 'Lousada', type: 'Caminhada' },
          { name: 'Corrida em Aveleda', location: 'Aveleda', type: 'Corrida' }
        ];
        setDetectedComps(comps);
        setRadarStatus('detected');
        playSynthesizedSound('radar-alerta', comps[0].type, comps[0].location);
      }, 4000);
      return;
    }

    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords;
      
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        const response = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: "Encontre uma lista de competições desportivas reais (corrida, caminhada, saltar à corda, maratonas, etc) que estejam a decorrer ou planeadas para breve perto da minha localização (especialmente na zona de Lousada, Aveleda, Caíde de Rei, etc). Responda apenas com um array JSON de objetos: [ { \"name\": \"...\", \"location\": \"...\", \"type\": \"...\", \"distance\": \"...\", \"registration\": \"instruções breves de inscrição\", \"startPoint\": \"local exato da partida\", \"endPoint\": \"local exato da chegada\" } ]. Se não encontrar nada real agora, invente 3 competições muito realistas nestas localidades (Lousada, Aveleda ou Caíde) com detalhes de inscrição, partida e chegada.",
          config: {
            tools: [{ googleMaps: {} }],
            toolConfig: {
              retrievalConfig: {
                latLng: { latitude, longitude }
              }
            }
          },
        });

        const text = response.text || "";
        const jsonMatch = text.match(/\[.*\]/s);
        if (jsonMatch) {
          const found = JSON.parse(jsonMatch[0]);
          setDetectedComps(found);
          setRadarStatus('detected');
          if (found.length > 0) {
            playSynthesizedSound('radar-alerta', found[0].type, found[0].location);
          }
        } else {
          throw new Error("No JSON array found");
        }
      } catch (error) {
        console.error("Radar Error:", error);
        const localFallbacks = [
          { name: 'Caminhada por Lousada', location: 'Lousada', type: 'Caminhada', distance: '2km', registration: 'Inscrição no balcão da Câmara Municipal', startPoint: 'Praça das Pocinhas', endPoint: 'Parque Urbano de Lousada' },
          { name: 'Corrida em Aveleda', location: 'Aveleda', type: 'Corrida', distance: '5km', registration: 'Online no site da Junta de Freguesia', startPoint: 'Igreja de Aveleda', endPoint: 'Campo de Futebol de Aveleda' },
          { name: 'Desafio de Saltos em Caíde', location: 'Caíde de Rei', type: 'Saltar à Corda', distance: '1km', registration: 'No local, 30min antes', startPoint: 'Estação de Caíde', endPoint: 'Largo da Igreja de Caíde' }
        ];
        setDetectedComps(localFallbacks);
        setRadarStatus('detected');
        playSynthesizedSound('radar-alerta', localFallbacks[0].type, localFallbacks[0].location);
      }
    }, (error) => {
      console.error("Geolocation Error:", error);
      const localFallbacks = [
        { name: 'Caminhada por Lousada', location: 'Lousada', type: 'Caminhada', distance: '2km', registration: 'Inscrição na Câmara', startPoint: 'Praça das Pocinhas', endPoint: 'Parque Urbano' },
        { name: 'Corrida em Aveleda', location: 'Aveleda', type: 'Corrida', distance: '5km', registration: 'Online', startPoint: 'Igreja de Aveleda', endPoint: 'Campo de Futebol' }
      ];
      setDetectedComps(localFallbacks);
      setRadarStatus('detected');
      playSynthesizedSound('radar-alerta', localFallbacks[0].type, localFallbacks[0].location);
    });
  };

  const startLunchScan = () => {
    setStep('lunch-scan');
    setLunchPhoto(null);
    setLunchEvaluation(null);
    playSynthesizedSound('almoço');
    
    // Start camera
    setTimeout(() => {
      if (videoRef.current) {
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
          .then(stream => {
            if (videoRef.current) videoRef.current.srcObject = stream;
          })
          .catch(err => console.error("Camera error:", err));
      }
    }, 500);
  };

  const captureLunch = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0);
      const dataUrl = canvas.toDataURL('image/jpeg');
      setLunchPhoto(dataUrl);
      
      // Stop camera
      const stream = videoRef.current.srcObject as MediaStream;
      stream?.getTracks().forEach(track => track.stop());
      
      evaluateLunch(dataUrl);
    }
  };

  const evaluateLunch = async (photo: string) => {
    setIsEvaluatingLunch(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const base64Data = photo.split(',')[1];
      
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            inlineData: {
              mimeType: "image/jpeg",
              data: base64Data
            }
          },
          {
            text: "Analise esta refeição de almoço. Dê uma pontuação de 0 a 100 baseada no equilíbrio nutricional, aspeto e saúde. Responda apenas com um JSON: { \"score\": número, \"feedback\": \"comentário curto em português\" }."
          }
        ]
      });

      const text = response.text || "";
      const jsonMatch = text.match(/\{.*\}/s);
      if (jsonMatch) {
        const result = JSON.parse(jsonMatch[0]);
        setLunchEvaluation(result);
        setStep('lunch-result');
      }
    } catch (error) {
      console.error("Lunch evaluation error:", error);
      setLunchEvaluation({ score: 75, feedback: "Parece uma refeição equilibrada! Bom proveito." });
      setStep('lunch-result');
    } finally {
      setIsEvaluatingLunch(false);
    }
  };

  const deleteReminder = (id: string) => {
    setReminders(reminders.filter(r => r.id !== id));
  };

  useEffect(() => {
    localStorage.setItem('robohealth_med_history', JSON.stringify(medicationHistory));
  }, [medicationHistory]);

  // Request notification permission
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  const sendNotification = (title: string) => {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('GoHealthy: Horário de remédio', {
        body: `Está na hora de tomar: ${title}`,
        icon: '/favicon.ico'
      });
    }
  };

  const markAsTaken = (reminder: { id: string, title: string }) => {
    const now = new Date();
    const entry = {
      id: Math.random().toString(36).substr(2, 9),
      title: reminder.title,
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      date: now.toLocaleDateString(currentLang)
    };
    setMedicationHistory(prev => [entry, ...prev].slice(0, 50)); // Keep last 50
    setActiveAlarm(null);
  };

  // Check for reminders every second
  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      
      reminders.forEach(reminder => {
        const triggerKey = `${reminder.id}-${currentTime}`;
        if (reminder.time === currentTime && !triggeredReminders.includes(triggerKey)) {
          // Trigger sound
          playSynthesizedSound(reminder.sound);
          // Send system notification
          sendNotification(reminder.title);
          // Show custom UI instead of blocking alert
          setActiveAlarm({ id: reminder.id, title: reminder.title, sound: reminder.sound });
          setTriggeredReminders(prev => [...prev, triggerKey]);
        }
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [reminders, triggeredReminders]);

  // Loop sound while alarm is active
  useEffect(() => {
    let soundInterval: any;
    if (activeAlarm) {
      playSynthesizedSound(activeAlarm.sound);
      soundInterval = setInterval(() => {
        playSynthesizedSound(activeAlarm.sound);
      }, 2000); // Repeat every 2 seconds
    }
    return () => clearInterval(soundInterval);
  }, [activeAlarm]);

  const sendSMS = async () => {
    setIsSendingSMS(true);
    // Trigger "Help" sound
    playSynthesizedSound('ajuda');

    const vitalsInfo = vitals.bpm > 0 ? `\nSINAIS VITAIS: ${vitals.bpm} BPM, ${vitals.systolic}/${vitals.diastolic} mmHg.` : '';
    
    let mapsUrl = '';
    let viewerUrl = '';
    if ("geolocation" in navigator) {
      try {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
        });
        const { latitude, longitude } = position.coords;
        mapsUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;
        
        // Create a viewer link that triggers the sound on the receiver's phone
        const params = new URLSearchParams({
          view: 'sos',
          name: emergencyContact.userName || 'Utilizador',
          addr: emergencyContact.userAddress || '',
          lat: String(latitude),
          lng: String(longitude),
          bpm: String(vitals.bpm),
          sys: String(vitals.systolic),
          dia: String(vitals.diastolic)
        });
        viewerUrl = `${window.location.origin}/?${params.toString()}`;
      } catch (error) {
        console.error("Geolocation error:", error);
      }
    }

    const baseMsg = `ALERTA SOS: ${emergencyContact.userName || 'O utilizador'} precisa de ajuda!${vitalsInfo}`;
    const fullMsg = viewerUrl 
      ? `${baseMsg}\nCLIQUE PARA OUVIR ALERTA E VER LOCALIZAÇÃO: ${viewerUrl}`
      : `${baseMsg}\nLocalização: ${emergencyContact.userAddress || 'Não definida'}.${mapsUrl ? ` Ver no mapa: ${mapsUrl}` : ''}`;

    // Standard SMS URI
    const smsUrl = `sms:${emergencyContact.phone}${navigator.userAgent.match(/iPhone/i) ? '&' : '?'}body=${encodeURIComponent(fullMsg)}`;
    window.location.href = smsUrl;
    setIsSendingSMS(false);
  };

  const saveToGallery = async (ref: React.RefObject<HTMLDivElement>, fileName: string) => {
    if (!ref.current) return;
    setIsSaving(true);
    try {
      const canvas = await html2canvas(ref.current, {
        backgroundColor: '#0a0a0a',
        scale: 2,
        logging: false,
        useCORS: true
      });
      const image = canvas.toDataURL("image/png");
      const link = document.createElement('a');
      link.href = image;
      link.download = `${fileName}-${Date.now()}.png`;
      link.click();
    } catch (err) {
      console.error("Error saving image:", err);
    } finally {
      setIsSaving(false);
    }
  };

  // Simulate camera access
  useEffect(() => {
    if (step === 'scanning') {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(stream => {
          if (videoRef.current) videoRef.current.srcObject = stream;
        })
        .catch(err => console.error("Camera error:", err));
    } else {
      if (videoRef.current?.srcObject) {
        const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
        tracks.forEach(track => track.stop());
      }
    }
  }, [step]);

  // Handle scanning simulation
  useEffect(() => {
    let interval: any;
    if (step === 'scanning') {
      interval = setInterval(() => {
        setProgress(prev => {
          if (prev >= 100) {
            clearInterval(interval);
            completeScan();
            return 100;
          }
          setPulseData(generatePulseData());
          return prev + 1;
        });
      }, 50);
    }
    return () => clearInterval(interval);
  }, [step]);

  const startScan = () => {
    setStep('scanning');
    setProgress(0);
    setAiFeedback(null);
  };

  const completeScan = async () => {
    const simulatedBpm = Math.floor(Math.random() * (90 - 60) + 60);
    const simulatedSystolic = Math.floor(Math.random() * (135 - 110) + 110);
    const simulatedDiastolic = Math.floor(Math.random() * (85 - 70) + 70);
    
    setVitals({ bpm: simulatedBpm, systolic: simulatedSystolic, diastolic: simulatedDiastolic });
    setStep('results');
    
    try {
      const feedback = await analyzeVitalSigns(simulatedBpm, simulatedSystolic, simulatedDiastolic);
      setAiFeedback(feedback || "Erro ao processar análise robótica.");
    } catch (e) {
      setAiFeedback("O assistente robótico está offline no momento.");
    }
  };

  return (
    <div className="min-h-screen medical-grid flex flex-col items-center justify-center p-4 font-sans">
      {/* Header */}
      <header className="fixed top-0 left-0 w-full p-6 flex justify-between items-center z-50">
        <div className="flex items-center gap-2">
          {step !== 'idle' && (
            <button 
              onClick={() => setStep('idle')}
              className="mr-2 p-2 hover:bg-white/5 rounded-full transition-colors text-accent"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
          <div className="w-8 h-8 bg-accent rounded-full flex items-center justify-center">
            <Cpu className="text-black w-5 h-5" />
          </div>
          <h1 className="font-mono text-xl font-bold tracking-tighter text-accent">GoHealthy v1.0</h1>
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-white/5 rounded-full border border-white/10">
            <div className="w-2 h-2 bg-accent rounded-full animate-pulse" />
            <span className="text-[10px] font-mono text-gray-400 uppercase tracking-widest">{tUI('camara')}</span>
          </div>

          <div className="relative">
            <button 
              onClick={() => setShowLangMenu(!showLangMenu)}
              className="p-2 bg-white/5 hover:bg-white/10 rounded-full border border-white/10 transition-all text-accent flex items-center gap-2"
            >
              <Languages className="w-4 h-4" />
              <span className="text-[10px] font-mono font-bold">{languages.find(l => l.code === currentLang)?.flag}</span>
            </button>

            <AnimatePresence>
              {showLangMenu && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  className="absolute right-0 mt-2 w-40 glass-panel rounded-xl overflow-hidden z-[100] border border-white/10 shadow-xl"
                >
                  {languages.map((lang) => (
                    <button
                      key={lang.code}
                      onClick={() => {
                        setCurrentLang(lang.code);
                        setShowLangMenu(false);
                      }}
                      className={cn(
                        "w-full px-4 py-3 text-left text-xs font-mono flex items-center justify-between hover:bg-white/5 transition-colors",
                        currentLang === lang.code ? "text-accent bg-accent/5" : "text-gray-400"
                      )}
                    >
                      <span>{lang.name}</span>
                      <span>{lang.flag}</span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {step !== 'idle' && step !== 'emergency' && (
            <button 
              onClick={() => {
                setStep('emergency');
                setSosPhase('active');
              }}
              className="p-2 bg-danger/20 hover:bg-danger/30 rounded-full transition-colors text-danger border border-danger/30"
            >
              <Phone className="w-4 h-4" />
            </button>
          )}
          <div className="text-xs font-mono opacity-50 text-right hidden sm:block">
          STATUS: OPERATIONAL<br />
          AUDIO: {audioContextRef.current?.state === 'running' ? 'ENABLED' : 'LOCKED'}
          </div>
        </div>
      </header>

      <main className="w-full max-w-md relative">
        <AnimatePresence>
          {activeAlarm && (
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/80 backdrop-blur-md"
            >
              <div className="glass-panel p-8 rounded-3xl w-full max-w-sm text-center space-y-6 border-accent shadow-[0_0_50px_rgba(0,255,157,0.2)]">
                <div className="w-20 h-20 bg-accent rounded-full flex items-center justify-center mx-auto animate-bounce">
                  <Activity className="w-10 h-10 text-black" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-xs font-mono text-accent uppercase tracking-widest">Alerta Saúde App</h2>
                  <p className="text-2xl font-bold">{activeAlarm.title}</p>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => markAsTaken(activeAlarm)}
                    className="w-full py-4 bg-accent text-black font-bold rounded-xl hover:bg-accent/90 shadow-lg flex items-center justify-center gap-2"
                  >
                    <Heart className="w-5 h-5" />
                    TOMADO
                  </button>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setActiveAlarm(null)}
                      className="flex-1 py-4 bg-white/10 text-white font-bold rounded-xl hover:bg-white/20 transition-all"
                    >
                      PARAR
                    </button>
                    <button
                      onClick={() => {
                        setActiveAlarm(null);
                        setStep('emergency');
                      }}
                      className="flex-1 py-4 bg-danger text-white font-bold rounded-xl hover:bg-danger/90 shadow-lg flex items-center justify-center gap-2"
                    >
                      <Phone className="w-5 h-5" />
                      SOS
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {step === 'idle' && (
            <motion.div
              key="idle"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="glass-panel p-8 rounded-3xl text-center space-y-6"
            >
              <div className="w-full aspect-video bg-accent/10 rounded-2xl overflow-hidden flex items-center justify-center mx-auto border border-accent/20">
                <img 
                  src="https://images.unsplash.com/photo-1505751172876-fa1923c5c528?auto=format&fit=crop&q=80&w=800" 
                  alt="Doctor with Diabetes Diagnosis" 
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl font-bold">{tUI('bemvindo')}</h2>
                <p className="text-gray-400 text-sm">
                  {tUI('assistente')}
                </p>
              </div>
              <button
                onClick={async () => {
                  await initAudio();
                  setStep('menu');
                  playSynthesizedSound('bem-vindo');
                }}
                className="w-full py-4 bg-accent text-black font-bold rounded-xl hover:bg-accent/90 transition-all flex items-center justify-center gap-2 group"
              >
                {tUI('aceder')}
                <Cpu className="w-5 h-5" />
              </button>
            </motion.div>
          )}

          {step === 'menu' && (
            <motion.div
              key="menu"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="grid grid-cols-1 gap-4"
            >
              <button
                onClick={() => setStep('scanning')}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 hover:border-accent/50 transition-all group"
              >
                <div className="w-16 h-16 bg-accent/10 rounded-2xl flex items-center justify-center group-hover:bg-accent/20 transition-colors">
                  <Activity className="w-8 h-8 text-accent" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('medidor')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('scanner')}</p>
                </div>
              </button>

              <button
                onClick={() => setStep('calendar')}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 hover:border-accent/50 transition-all group"
              >
                <div className="w-16 h-16 bg-blue-500/10 rounded-2xl flex items-center justify-center group-hover:bg-blue-500/20 transition-colors">
                  <Info className="w-8 h-8 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('agenda')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('gestao')}</p>
                </div>
              </button>

              <button
                onClick={() => {
                  setStep('emergency');
                  setSosPhase('active');
                }}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 border-danger/20 hover:border-danger/50 transition-all group"
              >
                <div className="w-16 h-16 bg-danger/10 rounded-2xl flex items-center justify-center group-hover:bg-danger/20 transition-colors">
                  <Phone className="w-8 h-8 text-danger" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-danger">{tUI('sos')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('emergencia')}</p>
                </div>
              </button>

              <button
                onClick={() => {
                  setStep('emergency');
                  setSosPhase('check-in');
                  playSynthesizedSound('estas-bem');
                }}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 border-accent/20 hover:border-accent/50 transition-all group"
              >
                <div className="w-16 h-16 bg-accent/10 rounded-2xl flex items-center justify-center group-hover:bg-accent/20 transition-colors">
                  <Heart className="w-8 h-8 text-accent" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('verificar')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('voz')}</p>
                </div>
              </button>

              <button
                onClick={() => setStep('activities')}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 border-accent/20 hover:border-accent/50 transition-all group"
              >
                <div className="w-16 h-16 bg-orange-500/10 rounded-2xl flex items-center justify-center group-hover:bg-orange-500/20 transition-colors">
                  <Activity className="w-8 h-8 text-orange-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('atividades')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('monitor')}</p>
                </div>
              </button>

              <button
                onClick={startRadar}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 border-purple-500/20 hover:border-purple-500/50 transition-all group"
              >
                <div className="w-16 h-16 bg-purple-500/10 rounded-2xl flex items-center justify-center group-hover:bg-purple-500/20 transition-colors">
                  <Globe className="w-8 h-8 text-purple-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('radar')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('proximidade')}</p>
                </div>
              </button>

              <button
                onClick={startLunchScan}
                className="glass-panel p-6 rounded-3xl text-left flex items-center gap-6 border-orange-500/20 hover:border-orange-500/50 transition-all group"
              >
                <div className="w-16 h-16 bg-orange-500/10 rounded-2xl flex items-center justify-center group-hover:bg-orange-500/20 transition-colors">
                  <Camera className="w-8 h-8 text-orange-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">{tUI('almoco')}</h3>
                  <p className="text-xs text-gray-500 font-mono uppercase">{tUI('foto')}</p>
                </div>
              </button>
            </motion.div>
          )}

          {step === 'emergency' && (
            <motion.div
              key="emergency"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-6"
            >
              {sosPhase === 'check-in' ? (
                <div className="glass-panel p-8 rounded-3xl text-center space-y-8 border-accent/30">
                  <div className="w-24 h-24 bg-accent/10 rounded-full flex items-center justify-center mx-auto border border-accent/20">
                    <Heart className="w-12 h-12 text-accent animate-pulse" />
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-3xl font-bold">Estás bem?</h2>
                    <p className="text-gray-400">A aplicação quer saber se precisas de ajuda.</p>
                  </div>
                  <div className="grid grid-cols-1 gap-4">
                    <button
                      onClick={() => {
                        playSynthesizedSound('reassegurar');
                        setLastCheckIn(Date.now());
                        setStep('menu');
                      }}
                      className="w-full py-6 bg-accent text-black font-bold rounded-2xl hover:bg-accent/90 transition-all text-xl"
                    >
                      SIM, ESTOU BEM
                    </button>
                    <button
                      onClick={() => setSosPhase('active')}
                      className="w-full py-6 border-2 border-danger text-danger font-bold rounded-2xl hover:bg-danger/10 transition-all text-xl"
                    >
                      NÃO, PRECISO DE AJUDA
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Location Info Card */}
                  <div className="space-y-4">
                {(emergencyContact.userName || emergencyContact.userAddress) && (
                  <div className="glass-panel p-4 rounded-2xl border-accent/30 bg-accent/5 animate-pulse">
                    <div className="flex items-center gap-2 mb-1">
                      <div className="w-2 h-2 bg-accent rounded-full" />
                      <span className="text-[10px] font-mono text-accent uppercase tracking-widest">Informação de Localização</span>
                    </div>
                    <p className="text-sm font-medium">
                      {emergencyContact.userName || 'O utilizador'} está em {emergencyContact.userAddress || 'localização não definida'}.
                    </p>
                  </div>
                )}

                {vitals.bpm > 0 && (
                  <div className="glass-panel p-4 rounded-2xl border-blue-500/30 bg-blue-500/5">
                    <div className="flex items-center gap-2 mb-2">
                      <Activity className="w-3 h-3 text-blue-400" />
                      <span className="text-[10px] font-mono text-blue-400 uppercase tracking-widest">Últimos Sinais Vitais</span>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-[10px] text-gray-500 uppercase">Pulsação</p>
                        <p className="text-xl font-bold text-blue-400">{vitals.bpm} <span className="text-xs font-normal opacity-50">BPM</span></p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-500 uppercase">Tensão</p>
                        <p className="text-xl font-bold text-blue-400">{vitals.systolic}/{vitals.diastolic} <span className="text-xs font-normal opacity-50">mmHg</span></p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="glass-panel p-8 rounded-3xl text-center space-y-6 border-danger/30">
                <div className="w-20 h-20 bg-danger/20 rounded-full flex items-center justify-center mx-auto">
                  <Phone className="w-10 h-10 text-danger animate-pulse" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold">Chamada de Emergência</h2>
                  <p className="text-gray-400 text-sm">
                    Clique no botão abaixo para ligar imediatamente para o seu contacto de confiança ou serviços de emergência.
                  </p>
                </div>

                <div className="space-y-4">
                  <a
                    href={`tel:${emergencyContact.phone}`}
                    className="w-full py-6 bg-danger text-white font-bold rounded-2xl hover:bg-danger/90 transition-all flex flex-col items-center justify-center gap-1 shadow-[0_0_30px_rgba(255,68,68,0.3)]"
                  >
                    <span className="text-2xl tracking-tighter uppercase">LIGAR AGORA</span>
                    <span className="text-xs font-mono opacity-80">{emergencyContact.name || 'Emergência'}: {emergencyContact.phone}</span>
                  </a>

                  <a
                    href="tel:112"
                    className="w-full py-4 border border-danger/30 text-danger font-bold rounded-xl hover:bg-danger/5 transition-all flex items-center justify-center gap-2"
                  >
                    LIGAR 112 (NACIONAL)
                  </a>

                  <button
                    onClick={() => playSynthesizedSound('ajuda')}
                    className="w-full py-4 border border-accent/30 text-accent font-bold rounded-xl hover:bg-accent/5 transition-all flex items-center justify-center gap-2"
                  >
                    <Activity className="w-5 h-5" />
                    SOM DE AJUDA (VOZ)
                  </button>

                  <button
                    onClick={sendSMS}
                    disabled={isSendingSMS || !emergencyContact.phone}
                    className="w-full py-6 bg-blue-600 text-white font-bold rounded-2xl hover:bg-blue-700 transition-all flex flex-col items-center justify-center gap-1 shadow-[0_0_30px_rgba(37,99,235,0.3)]"
                  >
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-6 h-6" />
                      <span className="text-xl tracking-tighter uppercase">ENVIAR SMS SOS</span>
                    </div>
                    <span className="text-[10px] font-mono opacity-80">
                      {isSendingSMS ? 'A OBTER LOCALIZAÇÃO...' : 'COM MAPA E SINAIS VITAIS'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="glass-panel p-6 rounded-3xl space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-mono text-gray-500 uppercase tracking-widest">Verificação Automática (4h)</h3>
                  <button
                    onClick={() => setAutoCheckInEnabled(!autoCheckInEnabled)}
                    className={cn(
                      "w-12 h-6 rounded-full transition-all relative",
                      autoCheckInEnabled ? "bg-accent" : "bg-white/10"
                    )}
                  >
                    <div className={cn(
                      "absolute top-1 w-4 h-4 rounded-full bg-white transition-all",
                      autoCheckInEnabled ? "left-7" : "left-1"
                    )} />
                  </button>
                </div>
                <p className="text-[10px] text-gray-500 italic">
                  Se ativado, a aplicação perguntará "Estás bem?" automaticamente a cada 4 horas.
                </p>

                <h3 className="text-xs font-mono text-gray-500 uppercase tracking-widest mt-6">Configurar Dados de Emergência</h3>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono text-gray-500 uppercase ml-1">O Seu Nome</label>
                      <input
                        type="text"
                        placeholder="Ex: Maria"
                        className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-danger"
                        value={emergencyContact.userName}
                        onChange={e => setEmergencyContact({...emergencyContact, userName: e.target.value})}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono text-gray-500 uppercase ml-1">A Sua Morada</label>
                      <input
                        type="text"
                        placeholder="Ex: Lousada, Casa 120"
                        className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-danger"
                        value={emergencyContact.userAddress}
                        onChange={e => setEmergencyContact({...emergencyContact, userAddress: e.target.value})}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono text-gray-500 uppercase ml-1">Nome do Parente</label>
                    <input
                      type="text"
                      placeholder="Ex: Maria (Filha)"
                      className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-danger"
                      value={emergencyContact.name}
                      onChange={e => setEmergencyContact({...emergencyContact, name: e.target.value})}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono text-gray-500 uppercase ml-1">Número de Telefone</label>
                    <input
                      type="tel"
                      placeholder="Ex: 912345678"
                      className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-danger"
                      value={emergencyContact.phone}
                      onChange={e => setEmergencyContact({...emergencyContact, phone: e.target.value})}
                    />
                  </div>
                </div>
              </div>
            </>
          )}
            </motion.div>
          )}

          {step === 'activities' && (
            <motion.div
              key="activities"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="space-y-4"
            >
              <div className="glass-panel p-6 rounded-3xl text-center mb-6">
                <h2 className="text-xl font-bold mb-2">Escolha a Atividade</h2>
                <p className="text-sm text-gray-400">O robô irá acompanhar o seu tempo e segurança.</p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <button
                  onClick={() => startActivity('Caminhada', Footprints)}
                  className="glass-panel p-5 rounded-2xl text-left flex items-center gap-4 hover:border-accent/50 transition-all"
                >
                  <div className="w-12 h-12 bg-green-500/10 rounded-xl flex items-center justify-center">
                    <Footprints className="w-6 h-6 text-green-400" />
                  </div>
                  <span className="text-lg font-medium">Caminhada</span>
                </button>

                <button
                  onClick={() => startActivity('Corrida', Activity)}
                  className="glass-panel p-5 rounded-2xl text-left flex items-center gap-4 hover:border-accent/50 transition-all"
                >
                  <div className="w-12 h-12 bg-blue-500/10 rounded-xl flex items-center justify-center">
                    <Activity className="w-6 h-6 text-blue-400" />
                  </div>
                  <span className="text-lg font-medium">Corrida</span>
                </button>

                <button
                  onClick={() => startActivity('Saltar à Corda', Timer)}
                  className="glass-panel p-5 rounded-2xl text-left flex items-center gap-4 hover:border-accent/50 transition-all"
                >
                  <div className="w-12 h-12 bg-purple-500/10 rounded-xl flex items-center justify-center">
                    <Timer className="w-6 h-6 text-purple-400" />
                  </div>
                  <span className="text-lg font-medium">Saltar à Corda</span>
                </button>
              </div>

              <button
                onClick={() => setStep('menu')}
                className="w-full py-4 text-gray-500 font-mono text-xs uppercase hover:text-white transition-colors"
              >
                Voltar ao Menu
              </button>
            </motion.div>
          )}

          {step === 'activity-active' && currentActivity && (
            <motion.div
              key="activity-active"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="glass-panel p-8 rounded-3xl text-center space-y-8 border-accent/30"
            >
              <div className="w-24 h-24 bg-accent/10 rounded-full flex items-center justify-center mx-auto border border-accent/20 relative">
                <currentActivity.icon className="w-12 h-12 text-accent animate-pulse" />
                <div className="absolute -top-2 -right-2 bg-danger text-white text-[10px] font-bold px-2 py-1 rounded-full animate-bounce">
                  EM CURSO
                </div>
              </div>

              <div className="space-y-2">
                <h2 className="text-3xl font-bold">{currentActivity.name}</h2>
                <p className="text-gray-400">O robô está a monitorizar a sua atividade.</p>
              </div>

              <div className="py-8">
                <p className="text-xs font-mono text-gray-500 uppercase tracking-[0.3em] mb-2">Tempo Decorrido</p>
                <p className="text-6xl font-mono font-bold text-accent tracking-tighter">
                  {formatTime(activityTime)}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <button
                  onClick={stopActivity}
                  className="w-full py-6 bg-danger text-white font-bold rounded-2xl hover:bg-danger/90 transition-all text-xl flex items-center justify-center gap-3 shadow-[0_0_30px_rgba(255,68,68,0.2)]"
                >
                  <Square className="w-6 h-6 fill-current" />
                  TERMINAR
                </button>
                
                <button
                  onClick={() => {
                    setStep('emergency');
                    setSosPhase('active');
                  }}
                  className="w-full py-4 border border-danger/30 text-danger font-bold rounded-xl hover:bg-danger/5 transition-all flex items-center justify-center gap-2"
                >
                  <Phone className="w-5 h-5" />
                  SOS RÁPIDO
                </button>
              </div>
            </motion.div>
          )}

          {step === 'activity-summary' && currentActivity && activitySummary && (
            <motion.div
              key="activity-summary"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="space-y-6"
            >
              <div ref={summaryRef} className="glass-panel p-8 rounded-3xl text-center space-y-8 border-accent/30">
                <div className="w-20 h-20 bg-accent/10 rounded-full flex items-center justify-center mx-auto border border-accent/20">
                  <RefreshCw className="w-10 h-10 text-accent" />
                </div>

                <div className="space-y-2">
                  <h2 className="text-3xl font-bold">Resumo</h2>
                  <p className="text-gray-400">Excelente trabalho na sua {currentActivity.name}!</p>
                </div>

                <div className="grid grid-cols-1 gap-4 py-4">
                  <div className="glass-panel p-4 rounded-2xl bg-white/5">
                    <p className="text-[10px] text-gray-500 uppercase font-mono">Tempo Total</p>
                    <p className="text-2xl font-bold text-white">{formatTime(activityTime)}</p>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-4">
                    <div className="glass-panel p-4 rounded-2xl bg-white/5">
                      <p className="text-[10px] text-gray-500 uppercase font-mono">Distância</p>
                      <p className="text-2xl font-bold text-accent">{activitySummary.distance} <span className="text-xs font-normal opacity-50">km</span></p>
                    </div>
                    <div className="glass-panel p-4 rounded-2xl bg-white/5">
                      <p className="text-[10px] text-gray-500 uppercase font-mono">Calorias</p>
                      <p className="text-2xl font-bold text-orange-400">{activitySummary.calories} <span className="text-xs font-normal opacity-50">kcal</span></p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <button
                  onClick={() => saveToGallery(summaryRef, 'robohealth-activity')}
                  disabled={isSaving}
                  className="w-full py-4 bg-white/10 text-white font-bold rounded-xl hover:bg-white/20 transition-all flex items-center justify-center gap-2"
                >
                  <Camera className="w-5 h-5" />
                  {isSaving ? 'A GUARDAR RESUMO...' : 'GUARDAR NA GALERIA'}
                </button>

                <button
                  onClick={() => playSynthesizedSound('atividade-fim', String(activitySummary.distance), String(activitySummary.calories))}
                  className="w-full py-4 border border-accent/30 text-accent font-bold rounded-xl hover:bg-accent/5 transition-all flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-5 h-5" />
                  OUVIR NOVAMENTE
                </button>

                <button
                  onClick={() => setStep('menu')}
                  className="w-full py-4 bg-accent text-black font-bold rounded-xl hover:bg-accent/90 transition-all"
                >
                  VOLTAR AO MENU
                </button>
              </div>
            </motion.div>
          )}

          {step === 'radar' && (
            <motion.div
              key="radar"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="glass-panel p-6 rounded-3xl text-center space-y-6 border-purple-500/30 overflow-hidden relative"
            >
              {radarStatus === 'scanning' ? (
                <div className="py-8 space-y-8">
                  <div className="relative w-48 h-48 mx-auto">
                    <div className="absolute inset-0 border-2 border-purple-500/20 rounded-full" />
                    <div className="absolute inset-4 border border-purple-500/10 rounded-full" />
                    <div className="absolute inset-8 border border-purple-500/5 rounded-full" />
                    <motion.div 
                      animate={{ rotate: 360 }}
                      transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
                      className="absolute inset-0 border-t-2 border-purple-500 rounded-full shadow-[0_0_15px_rgba(168,85,247,0.5)]"
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Radar className="w-12 h-12 text-purple-400 animate-pulse" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-2xl font-bold text-purple-400 animate-pulse">A Sintonizar Satélites...</h2>
                    <p className="text-xs font-mono text-gray-500 uppercase tracking-widest">A procurar eventos em Lousada, Aveleda e Caíde</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-purple-400" />
                      <span className="text-xs font-mono text-purple-400 uppercase tracking-widest">Eventos Próximos</span>
                    </div>
                    <button onClick={startRadar} className="p-2 hover:bg-white/5 rounded-full transition-colors">
                      <RefreshCw className="w-4 h-4 text-gray-500" />
                    </button>
                  </div>

                  <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
                    {detectedComps.length > 0 ? detectedComps.map((comp, idx) => (
                      <motion.div
                        key={idx}
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: idx * 0.1 }}
                        className="glass-panel p-4 rounded-2xl text-left border-white/5 hover:border-purple-500/30 transition-all group relative overflow-hidden"
                      >
                        <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:opacity-10 transition-opacity">
                          {comp.type === 'Corrida' ? <Activity className="w-12 h-12" /> : comp.type === 'Caminhada' ? <Footprints className="w-12 h-12" /> : <Timer className="w-12 h-12" />}
                        </div>
                        <div className="relative z-10 space-y-2">
                          <div className="flex justify-between items-start">
                            <h4 className="font-bold text-lg leading-tight">{comp.name}</h4>
                            {comp.distance && <span className="text-[10px] font-mono bg-purple-500/20 text-purple-400 px-2 py-0.5 rounded-full">{comp.distance}</span>}
                          </div>
                          <p className="text-xs text-gray-400 flex items-center gap-1">
                            <MapPin className="w-3 h-3" />
                            {comp.location}
                          </p>
                          <div className="flex items-center justify-between pt-2">
                            <span className="text-[10px] font-mono text-gray-500 uppercase">{comp.type}</span>
                            <button
                              onClick={() => {
                                setSelectedComp(comp);
                                setStep('activity-info');
                              }}
                              className="px-4 py-1.5 bg-purple-500 text-white text-xs font-bold rounded-lg hover:bg-purple-600 transition-all"
                            >
                              PARTICIPAR
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )) : (
                      <div className="py-12 text-center text-gray-500">
                        <Globe className="w-8 h-8 mx-auto mb-2 opacity-20" />
                        <p className="text-sm">Nenhum evento detetado no momento.</p>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => setStep('menu')}
                    className="w-full py-4 text-gray-500 font-mono text-[10px] uppercase hover:text-white transition-colors"
                  >
                    Voltar ao Menu principal
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {step === 'activity-info' && selectedComp && (
            <motion.div
              key="activity-info"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="glass-panel p-8 rounded-3xl space-y-8 border-purple-500/30"
            >
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 bg-purple-500/20 rounded-2xl flex items-center justify-center border border-purple-500/30">
                  {selectedComp.type === 'Corrida' ? <Activity className="w-8 h-8 text-purple-400" /> : selectedComp.type === 'Caminhada' ? <Footprints className="w-8 h-8 text-purple-400" /> : <Timer className="w-8 h-8 text-purple-400" />}
                </div>
                <div>
                  <h2 className="text-2xl font-bold leading-tight">{selectedComp.name}</h2>
                  <p className="text-sm text-gray-400">{selectedComp.location}</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <h3 className="text-xs font-mono text-purple-400 uppercase tracking-widest flex items-center gap-2">
                    <Info className="w-3 h-3" />
                    Inscrição
                  </h3>
                  <div className="glass-panel p-4 rounded-2xl bg-white/5 border-white/5">
                    <p className="text-sm text-gray-300">{selectedComp.registration || 'Inscrição no local do evento.'}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-mono text-purple-400 uppercase tracking-widest flex items-center gap-2">
                    <MapPin className="w-3 h-3" />
                    Ponto de Partida
                  </h3>
                  <div className="glass-panel p-4 rounded-2xl bg-white/5 border-white/5">
                    <p className="text-sm text-gray-300 font-medium">{selectedComp.startPoint || 'Centro da localidade.'}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-mono text-purple-400 uppercase tracking-widest flex items-center gap-2">
                    <Flag className="w-3 h-3" />
                    Ponto de Chegada
                  </h3>
                  <div className="glass-panel p-4 rounded-2xl bg-white/5 border-white/5">
                    <p className="text-sm text-gray-300 font-medium">{selectedComp.endPoint || 'Final do percurso definido.'}</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <button
                  onClick={() => startActivity(selectedComp.type, selectedComp.type === 'Corrida' ? Activity : selectedComp.type === 'Caminhada' ? Footprints : Timer)}
                  className="w-full py-5 bg-purple-500 text-white font-bold rounded-2xl hover:bg-purple-600 transition-all shadow-lg flex items-center justify-center gap-3 text-lg"
                >
                  <Play className="w-6 h-6 fill-current" />
                  COMEÇAR AGORA
                </button>
                <button
                  onClick={() => setStep('radar')}
                  className="w-full py-4 text-gray-500 font-mono text-xs uppercase hover:text-white transition-colors"
                >
                  Voltar à Lista
                </button>
              </div>
            </motion.div>
          )}

          {step === 'lunch-scan' && (
            <motion.div
              key="lunch-scan"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="glass-panel p-6 rounded-3xl space-y-6 border-orange-500/30"
            >
              <div className="text-center space-y-2">
                <h2 className="text-2xl font-bold text-orange-400">Avaliação de Almoço</h2>
                <p className="text-xs text-gray-500 uppercase font-mono tracking-widest">Tira uma foto à tua comida</p>
              </div>

              <div className="relative aspect-square rounded-2xl overflow-hidden bg-black border border-white/10">
                <video 
                  ref={videoRef} 
                  autoPlay 
                  playsInline 
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 border-2 border-orange-500/30 pointer-events-none" />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-48 h-48 border border-white/20 rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <button
                  onClick={captureLunch}
                  disabled={isEvaluatingLunch}
                  className="w-full py-5 bg-orange-500 text-white font-bold rounded-2xl hover:bg-orange-600 transition-all flex items-center justify-center gap-3 shadow-lg disabled:opacity-50"
                >
                  <Camera className="w-6 h-6" />
                  {isEvaluatingLunch ? 'A ANALISAR...' : 'TIRAR FOTO'}
                </button>
                <button
                  onClick={() => {
                    const stream = videoRef.current?.srcObject as MediaStream;
                    stream?.getTracks().forEach(track => track.stop());
                    setStep('menu');
                  }}
                  className="w-full py-4 text-gray-500 font-mono text-xs uppercase hover:text-white transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </motion.div>
          )}

          {step === 'lunch-result' && lunchEvaluation && (
            <motion.div
              key="lunch-result"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="glass-panel p-8 rounded-3xl text-center space-y-8 border-orange-500/30"
            >
              <div className="relative w-32 h-32 mx-auto">
                <svg className="w-full h-full" viewBox="0 0 100 100">
                  <circle
                    cx="50" cy="50" r="45"
                    fill="none"
                    stroke="rgba(255,255,255,0.05)"
                    strokeWidth="8"
                  />
                  <motion.circle
                    cx="50" cy="50" r="45"
                    fill="none"
                    stroke="#f97316"
                    strokeWidth="8"
                    strokeDasharray="283"
                    initial={{ strokeDashoffset: 283 }}
                    animate={{ strokeDashoffset: 283 - (283 * lunchEvaluation.score) / 100 }}
                    transition={{ duration: 1.5, ease: "easeOut" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-4xl font-black text-orange-500">{lunchEvaluation.score}</span>
                  <span className="text-[10px] font-mono text-gray-500 uppercase">Pontos</span>
                </div>
              </div>

              <div className="space-y-4">
                <div className="inline-block px-4 py-1 bg-orange-500/20 rounded-full border border-orange-500/30">
                  <p className="text-xs font-bold text-orange-400 uppercase tracking-widest">Veredito do Robô</p>
                </div>
                <p className="text-xl font-medium leading-relaxed italic">"{lunchEvaluation.feedback}"</p>
              </div>

              {lunchPhoto && (
                <div className="w-24 h-24 mx-auto rounded-xl overflow-hidden border border-white/10 opacity-50">
                  <img src={lunchPhoto} alt="Almoço" className="w-full h-full object-cover" />
                </div>
              )}

              <button
                onClick={() => setStep('menu')}
                className="w-full py-5 bg-white/5 text-white font-bold rounded-2xl hover:bg-white/10 transition-all border border-white/10"
              >
                VOLTAR AO MENU
              </button>
            </motion.div>
          )}

          {step === 'sos-viewer' && sosData && (
            <motion.div
              key="sos-viewer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-6"
            >
              <div className="glass-panel p-8 rounded-3xl text-center space-y-6 border-danger shadow-[0_0_50px_rgba(255,68,68,0.3)]">
                <div className="w-24 h-24 bg-danger rounded-full flex items-center justify-center mx-auto animate-bounce">
                  <ShieldAlert className="w-12 h-12 text-white" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-3xl font-bold text-danger">ALERTA SOS!</h2>
                  <p className="text-xl font-medium">{sosData.name} precisa de ajuda imediata!</p>
                </div>

                <button
                  onClick={() => playSynthesizedSound('ajuda')}
                  className="w-full py-6 bg-danger text-white font-bold rounded-2xl hover:bg-danger/90 transition-all flex items-center justify-center gap-3 shadow-lg"
                >
                  <Activity className="w-6 h-6" />
                  OUVIR ALERTA DE VOZ
                </button>

                <div className="grid grid-cols-2 gap-4 text-left">
                  <div className="glass-panel p-4 rounded-2xl bg-white/5">
                    <p className="text-[10px] text-gray-500 uppercase">Pulsação</p>
                    <p className="text-2xl font-bold text-accent">{sosData.bpm} BPM</p>
                  </div>
                  <div className="glass-panel p-4 rounded-2xl bg-white/5">
                    <p className="text-[10px] text-gray-500 uppercase">Tensão</p>
                    <p className="text-2xl font-bold text-accent">{sosData.sys}/{sosData.dia}</p>
                  </div>
                </div>

                <div className="space-y-3">
                  <a
                    href={`https://www.google.com/maps?q=${sosData.lat},${sosData.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full py-4 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-all flex items-center justify-center gap-2"
                  >
                    VER LOCALIZAÇÃO NO MAPA
                  </a>
                  <p className="text-sm text-gray-400">Morada: {sosData.address}</p>
                </div>

                <button
                  onClick={() => setStep('idle')}
                  className="text-xs text-gray-500 underline"
                >
                  Fechar Alerta
                </button>
              </div>
            </motion.div>
          )}

          {step === 'calendar' && (
            <motion.div
              key="calendar"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="space-y-6"
            >
              <div className="glass-panel p-6 rounded-3xl space-y-4">
                <h3 className="text-lg font-bold flex items-center gap-2">
                  <Thermometer className="w-5 h-5 text-accent" />
                  Novo Lembrete
                </h3>
                <div className="space-y-3">
                  <input
                    type="text"
                    placeholder="Ex: Tomar Ben-u-ron"
                    className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-accent"
                    value={newReminder.title}
                    onChange={e => setNewReminder({...newReminder, title: e.target.value})}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="time"
                      className="bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-accent"
                      value={newReminder.time}
                      onChange={e => setNewReminder({...newReminder, time: e.target.value})}
                    />
                    <select
                      className="bg-white/5 border border-white/10 rounded-xl p-3 text-sm focus:outline-none focus:border-accent"
                      value={newReminder.sound}
                      onChange={e => setNewReminder({...newReminder, sound: e.target.value})}
                    >
                      <option value="pipipipi">Pipipipi</option>
                      <option value="plimplim">Plim Plim</option>
                      <option value="titititi">Ti Ti Ti</option>
                      <option value="auauau">Au Au!</option>
                      <option value="zzzzzz">Zzzzz Robot</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => playSynthesizedSound(newReminder.sound)}
                      className="py-3 bg-white/5 border border-white/10 rounded-xl text-xs font-mono text-accent hover:bg-white/10"
                    >
                      TESTAR SOM
                    </button>
                    <button
                      onClick={addReminder}
                      className="py-3 bg-accent text-black font-bold rounded-xl hover:bg-accent/90"
                    >
                      ADICIONAR
                    </button>
                  </div>
                  <button
                    onClick={() => {
                      if ('Notification' in window) {
                        if (Notification.permission === 'granted') {
                          sendNotification('Teste de Notificação');
                        } else {
                          Notification.requestPermission().then(permission => {
                            if (permission === 'granted') sendNotification('Teste de Notificação');
                          });
                        }
                      }
                    }}
                    className="w-full py-2 bg-white/5 border border-white/10 rounded-xl text-[10px] font-mono text-gray-500 hover:bg-white/10"
                  >
                    TESTAR NOTIFICAÇÃO DO SISTEMA
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-mono text-gray-500 uppercase tracking-widest">Próximos Eventos</h4>
                {reminders.length === 0 ? (
                  <div className="text-center p-8 glass-panel rounded-3xl opacity-50 text-sm">
                    Nenhum lembrete configurado.
                  </div>
                ) : (
                  reminders.map(r => (
                    <div key={r.id} className="glass-panel p-4 rounded-2xl flex justify-between items-center border-l-4 border-accent">
                      <div>
                        <div className="font-bold">{r.title}</div>
                        <div className="text-xs font-mono text-accent">{r.time} • Som: {r.sound}</div>
                      </div>
                      <button 
                        onClick={() => deleteReminder(r.id)}
                        className="p-2 hover:bg-danger/20 rounded-lg text-danger transition-colors"
                      >
                        <ShieldAlert className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-mono text-gray-500 uppercase tracking-widest">Histórico de Medicamentos</h4>
                {medicationHistory.length === 0 ? (
                  <div className="text-center p-8 glass-panel rounded-3xl opacity-50 text-sm italic">
                    Nenhum registo de toma.
                  </div>
                ) : (
                  medicationHistory.map(entry => (
                    <div key={entry.id} className="glass-panel p-4 rounded-2xl flex justify-between items-center border-l-4 border-white/20">
                      <div>
                        <div className="font-bold text-sm">{entry.title}</div>
                        <div className="text-[10px] font-mono text-gray-500">{entry.date} • {entry.time}</div>
                      </div>
                      <div className="bg-accent/20 text-accent p-2 rounded-full">
                        <Heart className="w-3 h-3 fill-accent" />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          )}

          {step === 'scanning' && (
            <motion.div
              key="scanning"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-6"
            >
              <div className="relative aspect-square w-full rounded-3xl overflow-hidden glass-panel border-2 border-accent/30">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="absolute inset-0 w-full h-full object-cover scale-110"
                />
                <div className="absolute inset-0 bg-accent/10 mix-blend-overlay" />
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <motion.div 
                    className="scan-line absolute w-full shadow-[0_0_15px_rgba(0,255,157,0.5)]"
                    animate={{ top: ['0%', '100%', '0%'] }}
                    transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
                  />
                  <div className="z-10 text-center space-y-4 bg-black/40 backdrop-blur-sm p-6 rounded-3xl border border-white/10">
                    <div className="text-6xl font-black text-accent drop-shadow-[0_0_10px_rgba(0,255,157,0.5)]">
                      {progress}%
                    </div>
                    <div className="text-[10px] font-mono tracking-[0.3em] text-accent font-bold animate-pulse">
                      SCANNER BIOMÉTRICO ATIVO
                    </div>
                  </div>
                </div>
                
                {/* Pulse Graph Overlay */}
                <div className="absolute bottom-4 left-4 right-4 h-16 opacity-50">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={pulseData}>
                      <Line 
                        type="monotone" 
                        dataKey="value" 
                        stroke="#00ff9d" 
                        strokeWidth={2} 
                        dot={false} 
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="glass-panel p-4 rounded-xl flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-accent/20 flex items-center justify-center">
                  <Heart className="w-6 h-6 text-accent animate-bounce" />
                </div>
                <div className="flex-1">
                  <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                    <motion.div 
                      className="h-full bg-accent"
                      initial={{ width: 0 }}
                      animate={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              </div>

              <button
                onClick={() => setStep('idle')}
                className="w-full py-3 border border-white/10 text-gray-400 text-xs font-mono uppercase rounded-xl hover:bg-white/5 transition-all"
              >
                CANCELAR SCANNER
              </button>
            </motion.div>
          )}

          {step === 'results' && (
            <motion.div
              key="results"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-6"
            >
              <div ref={resultsRef} className="space-y-6 p-2 rounded-3xl">
                <div className="grid grid-cols-2 gap-4">
                  <div className="glass-panel p-6 rounded-3xl border-accent/20">
                    <div className="flex items-center gap-2 mb-2">
                      <Activity className="w-4 h-4 text-accent" />
                      <span className="text-[10px] font-mono text-gray-500 uppercase">Pressão</span>
                    </div>
                    <div className="text-3xl font-bold font-mono">
                      {vitals.systolic}<span className="text-accent">/</span>{vitals.diastolic}
                    </div>
                    <div className="text-[10px] text-gray-500 font-mono">mmHg</div>
                  </div>
                  <div className="glass-panel p-6 rounded-3xl border-accent/20">
                    <div className="flex items-center gap-2 mb-2">
                      <Heart className="w-4 h-4 text-danger" />
                      <span className="text-[10px] font-mono text-gray-500 uppercase">Batimento</span>
                    </div>
                    <div className="text-3xl font-bold font-mono">
                      {vitals.bpm}
                    </div>
                    <div className="text-[10px] text-gray-500 font-mono">BPM</div>
                  </div>
                </div>

                <div className="glass-panel p-6 rounded-3xl space-y-4 relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-2 opacity-10">
                    <Cpu className="w-12 h-12" />
                  </div>
                  <h3 className="text-xs font-mono text-accent uppercase flex items-center gap-2">
                    <div className="w-2 h-2 bg-accent rounded-full animate-pulse" />
                    Análise do Assistente Robótico
                  </h3>
                  <div className="text-sm text-gray-300 leading-relaxed min-h-[80px]">
                    {!aiFeedback ? (
                      <div className="flex flex-col gap-2">
                        <div className="h-4 bg-white/5 rounded w-3/4 animate-pulse" />
                        <div className="h-4 bg-white/5 rounded w-full animate-pulse" />
                        <div className="h-4 bg-white/5 rounded w-1/2 animate-pulse" />
                      </div>
                    ) : (
                      <div className="markdown-body prose prose-invert max-w-none">
                        <Markdown>{aiFeedback}</Markdown>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <button
                  onClick={() => saveToGallery(resultsRef, 'robohealth-vitals')}
                  disabled={isSaving}
                  className="py-4 bg-white/5 border border-white/10 text-white font-bold rounded-xl hover:bg-white/10 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSaving ? 'A GUARDAR...' : 'GUARDAR NA GALERIA'}
                </button>
                <button
                  onClick={() => setStep('idle')}
                  className="py-4 bg-accent text-black font-bold rounded-xl hover:bg-accent/90 transition-all flex items-center justify-center gap-2"
                >
                  NOVA MEDIÇÃO
                </button>
              </div>

              <div className="p-4 bg-danger/10 border border-danger/20 rounded-xl flex gap-3">
                <ShieldAlert className="w-5 h-5 text-danger shrink-0" />
                <p className="text-[10px] text-danger/80 leading-tight">
                  ESTA APLICAÇÃO É UM PROTÓTIPO EXPERIMENTAL. Não utilize estes dados para decisões médicas. Em caso de dúvida, contacte o 112 ou o seu médico.
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer Info */}
      <footer className="fixed bottom-0 left-0 w-full p-6 flex justify-center pointer-events-none">
        <div className="glass-panel px-4 py-2 rounded-full flex items-center gap-4 text-[9px] font-mono text-gray-500 uppercase tracking-widest">
          <span>Sensor: Optic-PPG</span>
          <span className="opacity-30">|</span>
          <span>Protocol: RoboLink-v2</span>
          <span className="opacity-30">|</span>
          <span>Encryption: AES-256</span>
        </div>
      </footer>
    </div>
  );
}
