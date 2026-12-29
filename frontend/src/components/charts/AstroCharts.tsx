import { formatBeijingShort } from "../../utils/time";
import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";

interface ChartWrapperProps {
  option: echarts.EChartsCoreOption;
  height?: number;
}

const EChartCanvas: React.FC<ChartWrapperProps> = ({ option, height = 220 }) => {
  const ref = useRef<HTMLDivElement>(null);
  const instRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const inst = echarts.init(ref.current, undefined, { renderer: "canvas" });
    instRef.current = inst;
    const ro = new ResizeObserver(() => inst.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      inst.dispose();
    };
  }, []);

  useEffect(() => {
    instRef.current?.setOption(option, true);
  }, [option]);

  return <div ref={ref} style={{ width: "100%", height: `${height}px` }} />;
};

export const TessLightcurveChart: React.FC<{
  odd: [number, number][];
  even: [number, number][];
  dark: boolean;
  height?: number;
}> = ({ odd, even, dark, height = 210 }) => {
  const ink = dark ? "#cbd5e1" : "#475569";
  const gridLine = dark ? "rgba(148,163,184,0.10)" : "rgba(0,0,0,0.06)";

  const option: echarts.EChartsCoreOption = {
    backgroundColor: "transparent",
    animationDuration: 320,
    grid: { top: 28, right: 14, bottom: 34, left: 54 },
    legend: {
      top: 0,
      right: 8,
      backgroundColor: "transparent",
      textStyle: { color: ink, fontSize: 11 },
      itemWidth: 10,
      itemHeight: 10,
    },
    tooltip: {
      trigger: "item",
      backgroundColor: dark ? "#0f172a" : "#ffffff",
      borderWidth: 0,
      textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 11 },
      formatter: (p: any) => `${p.seriesName}<br/>相位: ${p.value[0].toFixed(3)} · 流量: ${p.value[1].toFixed(5)}`,
    },
    xAxis: {
      type: "value",
      name: "相位",
      nameLocation: "middle",
      nameGap: 20,
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: { color: ink, fontSize: 10 },
      splitLine: { lineStyle: { color: gridLine } },
    },
    yAxis: {
      type: "value",
      scale: true,
      axisLabel: { color: ink, fontSize: 10, formatter: (v: number) => v.toFixed(4) },
      splitLine: { lineStyle: { color: gridLine } },
    },
    series: [
      {
        name: "奇数次凌星",
        type: "scatter",
        symbolSize: 4.5,
        itemStyle: { color: dark ? "#38BDF8" : "#0072B2", opacity: 0.82 },
        data: odd,
      },
      {
        name: "偶数次凌星",
        type: "scatter",
        symbolSize: 4.5,
        itemStyle: { color: dark ? "#F59E0B" : "#D55E00", opacity: 0.82 },
        data: even,
      },
    ],
  };

  return <EChartCanvas option={option} height={height} />;
};

export const GaiaRvPhaseChart: React.FC<{
  gaiaPoints: { phase: number; rv_kms: number; rv_err_kms: number }[];
  lamostPoints?: { phase: number; rv_kms: number; snr: number }[];
  dark: boolean;
  height?: number;
}> = ({ gaiaPoints, lamostPoints = [], dark, height = 210 }) => {
  const ink = dark ? "#cbd5e1" : "#475569";
  const gridLine = dark ? "rgba(148,163,184,0.10)" : "rgba(0,0,0,0.06)";

  const option: echarts.EChartsCoreOption = {
    backgroundColor: "transparent",
    animationDuration: 320,
    grid: { top: 28, right: 14, bottom: 34, left: 50 },
    legend: {
      top: 0,
      right: 8,
      backgroundColor: "transparent",
      textStyle: { color: ink, fontSize: 11 },
      itemWidth: 10,
      itemHeight: 10,
    },
    tooltip: {
      trigger: "item",
      backgroundColor: dark ? "#0f172a" : "#ffffff",
      borderWidth: 0,
      textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 11 },
      formatter: (p: any) => `${p.seriesName}<br/>相位: ${p.value[0].toFixed(3)} · RV: ${p.value[1].toFixed(2)} km/s`,
    },
    xAxis: {
      type: "value",
      min: 0,
      max: 1,
      name: "轨道相位",
      nameLocation: "middle",
      nameGap: 20,
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: { color: ink, fontSize: 10 },
      splitLine: { lineStyle: { color: gridLine } },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: "RV (km/s)",
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: { color: ink, fontSize: 10 },
      splitLine: { lineStyle: { color: gridLine } },
    },
    series: [
      {
        name: "Gaia DR4 RV",
        type: "scatter",
        symbolSize: 7.5,
        itemStyle: { color: dark ? "#34D399" : "#009E73" },
        data: gaiaPoints.map((p) => [p.phase, p.rv_kms]),
      },
      ...(lamostPoints.length > 0
        ? [
            {
              name: "LAMOST DR11",
              type: "scatter",
              symbol: "diamond",
              symbolSize: 7.5,
              itemStyle: { color: dark ? "#F472B6" : "#CC79A7" },
              data: lamostPoints.map((p) => [p.phase, p.rv_kms]),
            },
          ]
        : []),
    ],
  };

  return <EChartCanvas option={option} height={height} />;
};

export const LamostSpectrumChart: React.FC<{
  points: [number, number][];
  obsid: string;
  dark: boolean;
  height?: number;
}> = ({ points, obsid, dark, height = 210 }) => {
  const ink = dark ? "#cbd5e1" : "#475569";
  const gridLine = dark ? "rgba(148,163,184,0.10)" : "rgba(0,0,0,0.06)";

  const option: echarts.EChartsCoreOption = {
    backgroundColor: "transparent",
    animationDuration: 260,
    grid: { top: 28, right: 14, bottom: 34, left: 48 },
    legend: {
      top: 0,
      right: 8,
      backgroundColor: "transparent",
      textStyle: { color: ink, fontSize: 11 },
    },
    tooltip: {
      trigger: "axis",
      backgroundColor: dark ? "#0f172a" : "#ffffff",
      borderWidth: 0,
      textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 11 },
    },
    xAxis: {
      type: "value",
      min: 3800,
      max: 9000,
      splitNumber: 5,
      name: "波长 (Å)",
      nameLocation: "middle",
      nameGap: 20,
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: {
        color: ink,
        fontSize: 10,
        hideOverlap: true,
        formatter: (val: number) => (val <= 3850 ? "" : val.toLocaleString()),
      },
      splitLine: { lineStyle: { color: gridLine } },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: "归一化流量",
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: { color: ink, fontSize: 10 },
      splitLine: { lineStyle: { color: gridLine } },
    },
    series: [
      {
        name: obsid,
        type: "line",
        showSymbol: false,
        lineStyle: { width: 1.5, color: "#0072B2" },
        data: points,
      },
    ],
  };

  return <EChartCanvas option={option} height={height} />;
};

export const XinglongAirmassChart: React.FC<{
  slots: { toi_id: string; min_airmass: number; window_start_utc: string; obs_status: string }[];
  dark: boolean;
  height?: number;
}> = ({ slots, dark, height = 220 }) => {
  const ink = dark ? "#cbd5e1" : "#475569";
  const gridLine = dark ? "rgba(148,163,184,0.10)" : "rgba(0,0,0,0.06)";

  const option: echarts.EChartsCoreOption = {
    backgroundColor: "transparent",
    animationDuration: 300,
    grid: { top: 24, right: 16, bottom: 38, left: 48 },
    tooltip: {
      trigger: "item",
      backgroundColor: dark ? "#0f172a" : "#ffffff",
      borderWidth: 0,
      textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 11 },
      formatter: (p: any) => {
        const d = slots[p.dataIndex];
        return `${d.toi_id}<br/>最佳窗口: ${formatBeijingShort(d.window_start_utc)} (UTC+8)<br/>最小 Airmass: ${d.min_airmass}`;
      },
    },
    xAxis: {
      type: "category",
      data: slots.map((s) => s.window_start_utc.slice(5, 16).replace("T", " ")),
      axisLabel: {
        color: ink,
        fontSize: 10,
        hideOverlap: true,
        interval: Math.max(0, Math.floor(slots.length / 5) - 1),
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      min: 0.95,
      max: 1.4,
      name: "Airmass",
      nameTextStyle: { color: ink, fontSize: 10 },
      axisLabel: { color: ink, fontSize: 10 },
      splitLine: { lineStyle: { color: gridLine } },
    },
    series: [
      {
        name: "兴隆窗口 Airmass",
        type: "scatter",
        symbolSize: 8,
        itemStyle: {
          color: (params: any) => {
            const st = slots[params.dataIndex]?.obs_status;
            return st === "COMPLETED" ? "#009E73" : st === "OBS_SCHEDULED" ? "#D55E00" : "#0072B2";
          },
        },
        data: slots.map((s) => s.min_airmass),
      },
    ],
  };

  return <EChartCanvas option={option} height={height} />;
};
