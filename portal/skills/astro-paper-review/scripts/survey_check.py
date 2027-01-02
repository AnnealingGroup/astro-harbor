"""Screen one light curve at a time. The report is diagnostic, never a verdict."""
import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np


def number(raw):
    try:
        return float(raw)
    except (TypeError, ValueError):
        return np.nan


def fit(y, err, columns):
    X = np.column_stack([np.ones(len(y)), *columns])
    if len(y) <= X.shape[1]:
        return {'status':'too_few_rows'}
    X = X / err[:,None]
    coef, _, rank, sv = np.linalg.lstsq(X, y / err, rcond=None)
    if rank != len(coef) or sv[0]/sv[-1] > 1e8:
        return {'status':'degenerate'}
    condition = float(sv[0]/sv[-1])
    residual = y/err - X@coef
    out = {'status':'fit', 'condition':condition, 'chi2':float(residual@residual),
           'dof':len(y)-len(coef)}
    if columns:
        amp = float(np.hypot(coef[1],coef[2]))
        out['first_pair_semi_amplitude'] = amp
        if amp:
            grad = coef[1:3]/amp
            cov = np.linalg.inv(X.T@X)[1:3,1:3]
            out['formal_amplitude_se'] = float(np.sqrt(max(0, grad@cov@grad)))
    return out


def diagnose(args):
    with args.csv.open(encoding='utf-8-sig',newline='') as f:
        reader=csv.DictReader(f)
        rows=list(reader)
        names=set(reader.fieldnames or [])
    if not rows or not {'time','value','error'}<=names:
        raise ValueError('需要非空 time,value,error 三列。')
    for key in ['object','source_id','band','filtercode']:
        if len({r[key] for r in rows if r.get(key)})>1:
            raise ValueError('每次只处理单源单波段，请按 '+key+' 分开。')
    def col(name):
        return np.array([number(r.get(name)) for r in rows],float)
    def indices(mask):
        return (np.flatnonzero(mask)+1).tolist()
    t,y,e=map(col,['time','value','error'])
    good = np.isfinite(t)&np.isfinite(y)&np.isfinite(e)&(e>0)
    if not good.any():
        raise ValueError('没有有限且误差为正的可评记录。')
    cutoff=args.max_error if args.max_error is not None else float(3*np.median(e[good]))
    if not np.isfinite(cutoff) or cutoff<=0 or (args.period is not None and
            (not np.isfinite(args.period) or args.period<=0)):
        raise ValueError('误差阈值和周期应是正的有限数。')
    high=good & (e>cutoff)
    risks={'invalid':indices(~good),'high_error':indices(high)}
    warnings=['单源单波段，序号从 1 开始，不含表头。阈值与条件数仅用于筛查。']
    variants={'as_supplied_valid':good,'without_high_error':good&~high}
    if args.survey=='ztf':
        warnings.append('catflags 与科学图像像素掩膜是两种字段。未置位不排除鬼影。仅在核实位定义后解释。')
        def bits(key):
            data=col(key)
            known=np.isfinite(data)&(data>=0)&(data<2**32)&(data==np.floor(data))
            risks['unknown_'+key]=indices(~known)
            return known,np.where(known,data,0).astype(np.int64)
        cat,c=bits('catflags')
        risk15=cat&((c & 32768)!=0)
        risks['catflags_bit15']=indices(risk15)
        risks['catflags_other_bits']=indices(cat&((c & 32767)!=0))
        if cat.any():
            variants['catflags_zero_only']=good&cat&(c==0)
        if args.verified_mask:
            known,m=bits('mask_or')
            g5=known&((m&32)!=0)
            g6=known&((m&64)!=0)&(t<=58779)
            risks['bright_ghost_bit5']=indices(g5)
            risks['charge_ghost_bit6_early']=indices(g6)
            risks['unexpected_late_bit6']=indices(known&((m&64)!=0)&(t>58779))
            if known.any():
                variants['known_masks_only']=good&known
                variants['known_masks_without_ghost_bits']=good&known&~(g5|g6)
                variants['combined_sensitivity']=good&known&~(g5|g6|risk15|high)
            else:
                warnings.append('没有可核实的像素掩膜值，鬼影未排除。')
        else:
            warnings.append('未确认掩膜位和 MJD，未运行鬼影位测试。')
        am=col('airmass')
        risks['airmass_above_2p2']=indices(am>2.2)
        risks['unknown_airmass']=indices(~np.isfinite(am))
        if not cat.all():
            warnings.append('部分或全部 catflags 缺失，不能按正常测点处理。')
    if args.survey=='gaia':
        angle=col('scan_deg')
        known=np.isfinite(angle)
        risks['missing_scan_deg']=indices(~known)
        if known.any():
            variants['known_angles']=good&known
            variants['known_angles_without_high_error']=good&known&~high
        else:
            warnings.append('缺少可用的逐历元扫描角，未检验角依赖。scan_deg 是此脚本的输入别名。请先核实该版实际可得的诊断或独立验证。')
        warnings.append('比较同一组扫描角有效行。时间和扫描角可能简并，振幅下降不等同于伪信号。')
    results={}
    for name,keep in variants.items():
        n=int(keep.sum())
        d=results[name]={'n':n}
        if n==0:
            continue
        yy,ee=y[keep],e[keep]
        d['weighted_mean']=float(np.average(yy,weights=(ee.min()/ee)**2))
        cols=[]
        if args.period:
            phase=2*np.pi*(t[keep]-min(t[keep]))/args.period
            cols=[np.cos(phase),np.sin(phase)]
            d['time_only']=fit(yy,ee,cols)
        if name.startswith('known_angles'):
            psi=np.deg2rad(angle[keep])
            harmonics=[2,4] if args.release.lower()=='dr4' else [2]
            d['angle_harmonics']=harmonics
            extra=[fn(k*psi) for k in harmonics for fn in [np.cos,np.sin]]
            d['angle_only']=fit(yy,ee,extra)
            if cols:
                d['time_plus_angle']=fit(yy,ee,cols+extra)
    return dict(survey=args.survey, release=args.release, rows=len(rows),period_days=args.period,
                max_error=cutoff, cutoff_source='provided' if args.max_error else '3x_median_diagnostic',
                risk_rows=risks, tests=results, limitations=warnings)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('csv',type=Path)
    p.add_argument('--survey',choices=['ztf','gaia','generic'],required=True)
    p.add_argument('--release',required=True)
    p.add_argument('--period',type=float,help='Trial period in days. No period search or FAP.')
    p.add_argument('--max-error',type=float)
    p.add_argument('--verified-mask',action='store_true',help='ZTF only: confirmed science image mask bits 5/6 and time in MJD')
    p.add_argument('--out',type=Path)
    args=p.parse_args()
    if args.survey=='gaia' and args.release.lower() not in ('dr3','dr4'):
        p.error('Gaia 扫描角只实现 DR3 / DR4 的示例。')
    output=json.dumps(diagnose(args),ensure_ascii=False,indent=2,allow_nan=False)
    if args.out:
        with args.out.open('x',encoding='utf-8') as f:
            f.write(output+'\n')
    else:
        print(output)


if __name__ == '__main__':
    try:
        main()
    except (ValueError,OSError,np.linalg.LinAlgError) as exc:
        print('无法完成测量检查。',exc,file=sys.stderr)
        sys.exit(2)
