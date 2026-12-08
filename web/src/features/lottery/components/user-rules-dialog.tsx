import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import {
  saveLotteryUserRules,
  type Lottery,
  type LotteryUserRule,
} from '../api'

export function LotteryUserRulesDialog(props: {
  activity: Lottery
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const nextRowKey = useRef((props.activity.user_rules ?? []).length)
  const [rules, setRules] = useState<(LotteryUserRule & { rowKey: string })[]>(
    () =>
      (props.activity.user_rules ?? []).map((rule, index) => ({
        ...rule,
        rowKey: String(index),
        excluded_prize_ids: [...rule.excluded_prize_ids],
      }))
  )
  const save = useMutation({
    mutationFn: () =>
      saveLotteryUserRules(
        props.activity.id,
        rules.map((rule) => ({
          user_id: rule.user_id,
          forced_prize_id: rule.forced_prize_id,
          excluded_prize_ids: rule.excluded_prize_ids,
        }))
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['lotteries'] })
      props.onClose()
    },
  })
  const invalid = rules.some(
    (rule, index) =>
      !Number.isSafeInteger(rule.user_id) ||
      rule.user_id <= 0 ||
      rules.some((other, i) => i !== index && other.user_id === rule.user_id) ||
      rule.excluded_prize_ids.includes(rule.forced_prize_id)
  )
  function update(index: number, value: Partial<LotteryUserRule>) {
    setRules((current) =>
      current.map((rule, i) => (i === index ? { ...rule, ...value } : rule))
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      title={t('User prize rules')}
      description={t(
        'Rules apply only to future draws. Unavailable forced prizes stop drawing without charging.'
      )}
    >
      <div className='space-y-4'>
        {rules.map((rule, index) => (
          <fieldset
            key={rule.rowKey}
            className='space-y-3 rounded-lg border p-3'
            disabled={save.isPending}
          >
            <Label htmlFor={`lottery-rule-user-${index}`}>{t('User ID')}</Label>
            <Input
              id={`lottery-rule-user-${index}`}
              type='number'
              min={1}
              step={1}
              value={rule.user_id || ''}
              onChange={(event) =>
                update(index, { user_id: Number(event.target.value) })
              }
            />
            <Label htmlFor={`lottery-rule-prize-${index}`}>
              {t('Guaranteed prize')}
            </Label>
            <Select
              value={String(rule.forced_prize_id)}
              onValueChange={(value) =>
                update(index, { forced_prize_id: Number(value) })
              }
              items={[
                { value: '0', label: t('None') },
                ...props.activity.prizes.map((prize) => ({
                  value: String(prize.id),
                  label: prize.name,
                })),
              ]}
            >
              <SelectTrigger id={`lottery-rule-prize-${index}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='0'>{t('None')}</SelectItem>
                {props.activity.prizes.map((prize) => (
                  <SelectItem key={prize.id} value={String(prize.id)}>
                    {prize.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-sm font-medium'>{t('Excluded prizes')}</p>
            {props.activity.prizes.map((prize) => (
              <Label key={prize.id} className='font-normal'>
                <Checkbox
                  checked={rule.excluded_prize_ids.includes(prize.id)}
                  onCheckedChange={(checked) =>
                    update(index, {
                      excluded_prize_ids: checked
                        ? [...rule.excluded_prize_ids, prize.id]
                        : rule.excluded_prize_ids.filter(
                            (id) => id !== prize.id
                          ),
                    })
                  }
                />
                {prize.name}
              </Label>
            ))}
            <Button
              variant='ghost'
              size='sm'
              onClick={() =>
                setRules((current) => current.filter((_, i) => i !== index))
              }
            >
              {t('Remove')}
            </Button>
          </fieldset>
        ))}
        {invalid && (
          <p role='alert' className='text-destructive text-sm'>
            {t(
              'User IDs must be unique positive integers. A guaranteed prize cannot be excluded.'
            )}
          </p>
        )}
        <div className='flex justify-between gap-2'>
          <Button
            variant='outline'
            disabled={save.isPending || rules.length >= 1000}
            onClick={() => {
              const rowKey = String(nextRowKey.current++)
              setRules((current) => [
                ...current,
                {
                  rowKey,
                  user_id: 0,
                  forced_prize_id: 0,
                  excluded_prize_ids: [],
                },
              ])
            }}
          >
            {t('Add user rule')}
          </Button>
          <Button
            disabled={invalid || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('Save')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
