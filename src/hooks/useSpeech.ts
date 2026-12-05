import { useCallback, useEffect, useRef, useState } from 'react';

export interface SpeechApi {
  supported: boolean;
  listening: boolean;
  listeningText: string;
  notice: string | null;
  speaking: boolean;
  start: (onFinal: (text: string) => void) => void;
  stop: () => void;
  speak: (text: string) => void;
  silence: () => void;
}

/** Web Speech API 래퍼 — 미지원 브라우저(iOS 사파리 등)에서는 안내 문구로 폴백한다. */
export function useSpeech(): SpeechApi {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [listeningText, setListeningText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    const Ctor = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined;
    setSupported(Boolean(Ctor));
    if (!Ctor) {
      const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);
      setNotice(
        isIOS
          ? 'iPhone 사파리는 음성 입력을 지원하지 않아요. 텍스트로 입력해 주세요.'
          : '이 브라우저는 음성 입력을 지원하지 않아요. 텍스트로 입력해 주세요.',
      );
    }
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        /* noop */
      }
    };
  }, []);

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* noop */
    }
  }, []);

  const start = useCallback(
    (onFinal: (text: string) => void) => {
      const Ctor = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined;
      if (!Ctor) {
        setNotice('이 브라우저는 음성 입력을 지원하지 않아요. 텍스트로 입력해 주세요.');
        return;
      }
      try {
        recRef.current?.abort();
      } catch {
        /* noop */
      }

      const rec = new Ctor();
      rec.lang = 'ko-KR';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      let finalText = '';
      rec.onstart = () => {
        setListening(true);
        setListeningText('');
        setNotice(null);
      };
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalText += result[0].transcript;
          else interim += result[0].transcript;
        }
        setListeningText(finalText || interim);
      };
      rec.onerror = (event) => {
        const code = event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setNotice('마이크 권한이 꺼져 있어요. 브라우저 설정에서 마이크를 허용해 주세요.');
        } else if (code === 'no-speech') {
          setNotice('잘 못 들었어요. 한 번 더 말해 주세요.');
        } else if (code !== 'aborted') {
          setNotice('음성 인식이 잠시 멈췄어요. 텍스트로 입력해도 괜찮아요.');
        }
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        const text = finalText.trim();
        setListeningText('');
        if (text) onFinal(text);
      };

      recRef.current = rec;
      try {
        rec.start();
      } catch {
        setNotice('음성 입력을 시작하지 못했어요. 잠시 후 다시 눌러 주세요.');
      }
    },
    [],
  );

  const speak = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setNotice('이 브라우저는 음성 출력을 지원하지 않아요.');
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/\n/g, '. ').replace(/₩/g, ''));
    utterance.lang = 'ko-KR';
    utterance.rate = 1.05;
    utterance.pitch = 1;
    const voice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith('ko'));
    if (voice) utterance.voice = voice;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(utterance);
  }, []);

  const silence = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  return { supported, listening, listeningText, notice, speaking, start, stop, speak, silence };
}
