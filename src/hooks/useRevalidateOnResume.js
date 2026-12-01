import { useEffect, useRef } from 'react'

// กันยิงซ้ำเมื่อเบราว์เซอร์ส่ง visibilitychange กับ online ติดกันในเสี้ยววินาที
const COOLDOWN_MS = 1000

/**
 * เรียก onResume เมื่อผู้ใช้เปิดจอมือถือ/สลับแท็บกลับมา หรือเมื่อเน็ตกลับมาออนไลน์
 *
 * หน้าสนามแบดเน็ตหลุดและคนล็อกจอบ่อย พอกลับมาเปิดหน้าเดิม websocket ของ
 * realtime มักเงียบไปก่อน ทำให้ข้อมูลค้างอยู่ที่สถานะเก่า — การดึงข้อมูลใหม่
 * อัตโนมัติตอนจอตื่นช่วยลดการต้องกดปุ่มรีเฟรชเอง
 */
export function useRevalidateOnResume(onResume, enabled = true) {
  const callbackRef = useRef(onResume)
  const lastRunRef = useRef(0)

  useEffect(() => {
    callbackRef.current = onResume
  }, [onResume])

  useEffect(() => {
    if (!enabled) return

    const trigger = () => {
      // แท็บซ่อนอยู่หรือเครื่องยังไม่มีเน็ต ไม่ต้องยิงให้เปลือง — รอให้เงื่อนไขครบค่อยเรียก
      if (document.visibilityState !== 'visible') return
      if (navigator.onLine === false) return

      const now = Date.now()
      if (now - lastRunRef.current < COOLDOWN_MS) return
      lastRunRef.current = now

      callbackRef.current?.()
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') trigger()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', trigger)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', trigger)
    }
  }, [enabled])
}
