"""Transcribe un WAV con faster-whisper. Uso: python transcribe.py <carpeta_modelo> <audio.wav> <idioma|auto>
Escribe una línea JSON por evento en stdout: {"info":...}, {"seg":...}, {"done":true}."""
import json
import os
import sys

from faster_whisper import WhisperModel


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    model_dir, audio, lang = sys.argv[1], sys.argv[2], sys.argv[3]
    model = WhisperModel(model_dir, device="auto", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    segments, info = model.transcribe(
        audio,
        language=None if lang == "auto" else lang,
        beam_size=5,
        vad_filter=True,
        condition_on_previous_text=False,  # evita repeticiones en audios largos
    )
    emit({"info": {"language": info.language, "duration": info.duration}})
    for s in segments:
        emit({"seg": {"start": s.start, "end": s.end, "text": s.text.strip()}})
    emit({"done": True})


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # el error llega a la UI
        emit({"error": str(e)})
        sys.exit(1)
